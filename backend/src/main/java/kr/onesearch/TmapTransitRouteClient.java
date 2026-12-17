package kr.onesearch;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpTimeoutException;
import java.time.Duration;
import java.time.LocalDateTime;
import java.time.format.DateTimeFormatter;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.TimeoutException;
import org.springframework.http.MediaType;
import org.springframework.http.client.reactive.JdkClientHttpConnector;
import org.springframework.web.reactive.function.client.ClientResponse;
import org.springframework.web.reactive.function.client.WebClient;
import reactor.core.publisher.Mono;
import tools.jackson.databind.ObjectMapper;

// Study only. The ordinary comparison interface has no departure time.
final class TmapTransitRouteClient {
    static final URI ENDPOINT = URI.create("https://apis.openapi.sk.com/transit/routes");
    private static final DateTimeFormatter SEARCH_TIME = DateTimeFormatter.ofPattern("uuuuMMddHHmm", Locale.ROOT);
    private final WebClient web;
    private final Duration timeout;
    private final ObjectMapper json = new ObjectMapper();

    enum Operation { OPERATING, NOT_OPERATING, UNKNOWN }
    record Availability(Operation operation, List<String> service) {}
    record Result(Lookup lookup, int returnedCount, List<Availability> availability, String reqDttm) {
        static Result failed(Status status) {
            return new Result(Lookup.failed(status), 0, List.of(), null);
        }
    }

    TmapTransitRouteClient(URI endpoint, String key, Duration timeout) {
        if (key == null || key.isBlank()) throw new IllegalArgumentException("TMAP_APP_KEY is required");
        this.timeout = timeout;
        var transport = HttpClient.newBuilder().connectTimeout(timeout)
                .followRedirects(HttpClient.Redirect.NEVER).build();
        web = WebClient.builder().baseUrl(endpoint.toString())
                .clientConnector(new JdkClientHttpConnector(transport))
                .defaultHeader("appKey", key)
                .codecs(c -> c.defaultCodecs().maxInMemorySize(8 * 1024 * 1024))
                .build();
    }

    Result find(Place origin, Place destination, LocalDateTime departure) {
        var request = Map.of("startX", origin.lng().toString(), "startY", origin.lat().toString(),
                "endX", destination.lng().toString(), "endY", destination.lat().toString(),
                "count", 5, "format", "json", "searchDttm", SEARCH_TIME.format(departure));
        return web.post().contentType(MediaType.APPLICATION_JSON).accept(MediaType.APPLICATION_JSON)
                .bodyValue(request).exchangeToMono(this::readResponse)
                .timeout(timeout).onErrorReturn(this::timedOut, Result.failed(Status.UPSTREAM_TIMEOUT))
                .onErrorReturn(Result.failed(Status.UPSTREAM_ERROR)).block();
    }

    private Mono<Result> readResponse(ClientResponse response) {
        return switch (response.statusCode().value()) {
            case 200 -> response.bodyToMono(byte[].class)
                    .map(bytes -> TmapRouteMapper.map(json.readTree(bytes)))
                    .defaultIfEmpty(Result.failed(Status.UPSTREAM_ERROR));
            case 408, 504 -> Mono.just(Result.failed(Status.UPSTREAM_TIMEOUT));
            case 429 -> Mono.just(Result.failed(Status.RATE_LIMITED));
            default -> Mono.just(Result.failed(Status.UPSTREAM_ERROR));
        };
    }

    private boolean timedOut(Throwable cause) {
        for (var error = cause; error != null; error = error.getCause()) {
            if (error instanceof TimeoutException || error instanceof HttpTimeoutException) return true;
        }
        return false;
    }
}
