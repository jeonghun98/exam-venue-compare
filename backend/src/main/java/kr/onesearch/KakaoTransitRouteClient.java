package kr.onesearch;

import java.net.http.HttpTimeoutException;
import java.time.Duration;
import java.util.List;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.Map;
import java.util.concurrent.TimeoutException;
import org.reactivestreams.Subscription;
import org.springframework.core.io.buffer.DataBuffer;
import org.springframework.http.MediaType;
import org.springframework.web.reactive.function.client.ClientResponse;
import org.springframework.web.reactive.function.client.WebClient;
import reactor.core.publisher.BaseSubscriber;
import reactor.core.publisher.Mono;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

final class KakaoTransitRouteClient implements TransitRouteClient, PlaceSearch {
    private final WebClient web;
    private final ObjectMapper json;
    private final Duration timeout;

    private final KakaoBudget budget;
    private final ExperimentMeter experiment;

    KakaoTransitRouteClient(WebClient web, ObjectMapper json, Duration timeout, KakaoBudget budget, ExperimentMeter experiment) {
        this.budget = budget;
        this.experiment = experiment;
        this.web = web;
        this.json = json;
        this.timeout = timeout;
    }

    @Override
    public String provider() {
        return "KAKAO";
    }

    @Override
    public Lookup find(Place origin, Place destination) {
        var payload = fetch("/v2/routing/publictraffic", Map.of(
                "start_x", origin.lng(), "start_y", origin.lat(), "end_x", destination.lng(), "end_y", destination.lat()));
        return payload.status == Status.OK ? KakaoRouteMapper.lookup(payload.body) : Lookup.failed(payload.status);
    }

    @Override
    public List<FoundPlace> search(String query, String type) {
        var payload = fetch("/v2/local/search/" + type + ".json", Map.of("query", query, "size", 10));
        if (payload.status != Status.OK) throw new SearchFailure(payload.status);
        var docs = payload.body.path("documents");
        if (!docs.isArray()) throw new SearchFailure(Status.UPSTREAM_ERROR);
        var found = new ArrayList<FoundPlace>();
        var seenIds = new HashSet<String>();
        var seenCoords = new HashSet<List<Double>>();
        for (var doc : docs) {
            try {
                double lng = Double.parseDouble(doc.path("x").asString(""));
                double lat = Double.parseDouble(doc.path("y").asString(""));
                if (!(Math.abs(lng) <= 180 && Math.abs(lat) <= 90)) continue;
                String addressName = doc.path("address_name").asString("");
                String name = type.equals("address") ? addressName : doc.path("place_name").asString("");
                String nativeId = doc.path("id").asString("");
                if (name.isBlank() || type.equals("keyword") && nativeId.isBlank()) continue;
                String id = type.equals("address") ? "address:" + lng + "," + lat : "kakao:" + nativeId;
                if (seenIds.contains(id) || !seenCoords.add(List.of(lng, lat))) continue;
                seenIds.add(id);
                String road = type.equals("address")
                        ? doc.path("road_address").path("address_name").asString("")
                        : doc.path("road_address_name").asString("");
                String lot = type.equals("address") ? doc.path("address").path("address_name").asString("") : addressName;
                if (lot.isBlank()) lot = addressName;
                found.add(new FoundPlace(id, name, lng, lat, road.isBlank() ? lot : road));
            } catch (NumberFormatException ignored) {
                // A single unusable result should not hide its valid siblings.
            }
        }
        return found;
    }

    private record Payload(Status status, JsonNode body, boolean authFailure) {
        static Payload failed(Status status) { return new Payload(status, null, false); }
    }

    private Payload fetch(String path, Map<String, ?> params) {
        boolean acquired = experiment == null ? budget.acquire() : experiment.acquire(budget);
        if (!acquired) return Payload.failed(Status.RATE_LIMITED);
        try {
            Payload payload = web.get().uri(uri -> {
                        uri.path(path);
                        params.keySet().forEach(key -> uri.queryParam(key, "{" + key + "}"));
                        return uri.build(params);
                    })
                    .accept(MediaType.APPLICATION_JSON)
                    .exchangeToMono(this::readResponse)
                    .timeout(timeout)
                    .onErrorResume(Exception.class, error -> Mono.just(Payload.failed(transportStatus(error))))
                    .block();
            if (experiment != null) experiment.received(payload.status, payload.authFailure);
            return payload;
        } finally {
            budget.release();
        }
    }

    private Mono<Payload> readResponse(ClientResponse response) {
        return switch (response.statusCode().value()) {
            case 200 -> body(response).map(node -> new Payload(Status.OK, node, false));
            case 400 -> body(response).map(node -> Payload.failed(kakaoError(node)));
            case 408, 504 -> headerFailure(response, Status.UPSTREAM_TIMEOUT);
            case 429 -> headerFailure(response, Status.RATE_LIMITED);
            default -> headerFailure(response, Status.UPSTREAM_ERROR);
        };
    }

    private static Mono<Payload> headerFailure(ClientResponse response, Status status) {
        // The status is conclusive. Cancel the unread body before exchangeToMono
        // drains it, so a stalled error body cannot overwrite a known 429/401/etc.
        response.bodyToFlux(DataBuffer.class).subscribe(new BaseSubscriber<>() {
            @Override protected void hookOnSubscribe(Subscription subscription) { cancel(); }
        });
        int code = response.statusCode().value();
        return Mono.just(new Payload(status, null, code == 401 || code == 403));
    }

    private Mono<JsonNode> body(ClientResponse response) {
        return response.bodyToMono(byte[].class).map(json::readTree)
                .switchIfEmpty(Mono.error(() -> new IllegalStateException("Empty Kakao response")));
    }

    private static Status kakaoError(JsonNode node) {
        var code = node.path("code");
        if (!code.isIntegralNumber() || !code.canConvertToInt()) return Status.UPSTREAM_ERROR;
        return switch (code.intValue()) {
            case -10, -11 -> Status.RATE_LIMITED;
            case -603 -> Status.UPSTREAM_TIMEOUT;
            default -> Status.UPSTREAM_ERROR;
        };
    }

    private static Status transportStatus(Throwable cause) {
        for (var error = cause; error != null; error = error.getCause()) {
            if (error instanceof TimeoutException || error instanceof HttpTimeoutException) return Status.UPSTREAM_TIMEOUT;
        }
        return Status.UPSTREAM_ERROR;
    }
}
