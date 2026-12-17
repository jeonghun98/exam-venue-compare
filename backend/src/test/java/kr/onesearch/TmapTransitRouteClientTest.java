package kr.onesearch;

import static org.assertj.core.api.Assertions.assertThat;

import com.sun.net.httpserver.HttpServer;
import java.net.InetSocketAddress;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.time.LocalDateTime;
import java.util.List;
import java.util.concurrent.atomic.AtomicReference;
import kr.onesearch.TmapTransitRouteClient.Availability;
import kr.onesearch.TmapTransitRouteClient.Operation;
import kr.onesearch.TmapTransitRouteClient.Result;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.ObjectMapper;

class TmapTransitRouteClientTest {
    private static final String BUS = """
            {"mode":"BUS","route":"간선:123","start":{"name":"가"},"end":{"name":"나"},
             "sectionTime":301,"service":1}
            """;
    private static final String SUBWAY = """
            {"mode":"SUBWAY","route":"2호선","start":{"name":"나"},"end":{"name":"다"},
             "sectionTime":400,"service":0}
            """;
    private static final String WALK = """
            {"mode":"WALK","sectionTime":61,"service":0}
            """;

    private record Response(int status, String body) {}
    private record Request(String method, URI uri, String key, String type, String body) {}
    private final AtomicReference<Response> reply = new AtomicReference<>();
    private final AtomicReference<Request> received = new AtomicReference<>();
    private HttpServer server;
    private TmapTransitRouteClient client;

    @BeforeEach
    void start() throws Exception {
        server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/", exchange -> {
            try (exchange) {
                var headers = exchange.getRequestHeaders();
                received.set(new Request(exchange.getRequestMethod(), exchange.getRequestURI(),
                        headers.getFirst("appKey"), headers.getFirst("Content-Type"),
                        new String(exchange.getRequestBody().readAllBytes(), StandardCharsets.UTF_8)));
                var response = reply.get();
                var bytes = response.body().getBytes(StandardCharsets.UTF_8);
                exchange.sendResponseHeaders(response.status(), bytes.length);
                exchange.getResponseBody().write(bytes);
            }
        });
        server.start();
        var uri = URI.create("http://127.0.0.1:" + server.getAddress().getPort() + "/transit/routes");
        client = new TmapTransitRouteClient(uri, "synthetic", Duration.ofSeconds(4));
    }

    @AfterEach
    void stop() {
        server.stop(0);
    }

    private Result lookup(int status, String body) {
        reply.set(new Response(status, body));
        return client.find(new Place("a", "A", 126.9, 37.48), new Place("b", "B", 127.03, 37.54),
                LocalDateTime.of(2027, 1, 2, 3, 0));
    }

    private static String routes(String... items) {
        return """
                {"metaData":{"requestParameters":{"reqDttm":"20261225131259"},"plan":{"itineraries":[%s]}}}
                """.formatted(String.join(",", items));
    }

    private static String item(String... steps) {
        return """
                {"totalTime":762,"transferCount":1,"totalWalkTime":61,"legs":[%s]}
                """.formatted(String.join(",", steps));
    }

    @Test
    void postsLocalTimeAndCoordinatesAndKeepsServiceAlignedWithSupportedRoutes() {
        var result = lookup(200, routes(item(WALK, BUS, SUBWAY), item(BUS, SUBWAY.replace("SUBWAY", "TRAIN")),
                item(WALK, BUS), item(BUS.replace("\"service\":1", "\"lane\":[{\"service\":1}]")),
                item(BUS.replace("\"service\":1", "\"service\":\"1\""), SUBWAY)));
        var request = received.get();
        assertThat(request.method()).isEqualTo("POST");
        assertThat(request.uri().toString()).isEqualTo("/transit/routes");
        assertThat(request.key()).isEqualTo("synthetic");
        assertThat(request.type()).startsWith("application/json");
        var json = new ObjectMapper();
        assertThat(json.readTree(request.body())).isEqualTo(json.readTree("""
                {"startX":"126.9","startY":"37.48","endX":"127.03","endY":"37.54",
                 "searchDttm":"202701020300","format":"json","count":5}
                """));
        assertThat(result.reqDttm()).isEqualTo("20261225131259");
        assertThat(result.returnedCount()).isEqualTo(5);
        assertThat(result.lookup().status()).isEqualTo(Status.OK);
        assertThat(result.lookup().routes()).hasSize(4);
        assertThat(result.lookup().routes().get(0)).isEqualTo(new Route(762, 1, 61, List.of(
                new Leg(Mode.WALK, null, null, null, 61),
                new Leg(Mode.BUS, "간선:123", "가", "나", 301),
                new Leg(Mode.SUBWAY, "2호선", "나", "다", 400))));
        assertThat(result.availability()).containsExactly(
                new Availability(Operation.NOT_OPERATING, List.of("1", "0")),
                new Availability(Operation.OPERATING, List.of("1")),
                new Availability(Operation.UNKNOWN, List.of("?")),
                new Availability(Operation.NOT_OPERATING, List.of("?", "0")));
    }

    @Test
    void distinguishesNoRouteFromUnsupportedMalformedAndTransportFailures() {
        assertThat(lookup(200, routes()).lookup().status()).isEqualTo(Status.NO_ROUTE);
        assertThat(lookup(200, "{\"status\":{\"resultCode\":14}}").lookup().status()).isEqualTo(Status.NO_ROUTE);
        for (var body : List.of("", "{", "{}", routes(item(WALK), item(BUS.replace("BUS", "EXPRESSBUS")),
                item(BUS.replace("가", "")), item(BUS).replace("762", "1.5")))) {
            assertThat(lookup(200, body).lookup()).isEqualTo(Lookup.failed(Status.UPSTREAM_ERROR));
        }
        for (int status : List.of(400, 401, 403, 500)) {
            assertThat(lookup(status, "private").lookup()).isEqualTo(Lookup.failed(Status.UPSTREAM_ERROR));
        }
        assertThat(lookup(429, "").lookup().status()).isEqualTo(Status.RATE_LIMITED);
        assertThat(lookup(504, "").lookup().status()).isEqualTo(Status.UPSTREAM_TIMEOUT);
    }

    @Test
    void selectsOnlyOperatingRoutesAndNeverFallsBackToGeneralProvider() {
        TransitRouteClient general = new TransitRouteClient() {
            public String provider() { return "KAKAO"; }
            public Lookup find(Place origin, Place destination) { throw new AssertionError("unexpected fallback"); }
        };
        var providers = new TransitProviderResolver(general, client, new TransitProviderResolver.Budget(System::nanoTime));
        var service = new RouteComparisonService(providers, 1);
        var a = new Place("a", "A", 126.9, 37.48);
        var b = new Place("b", "B", 127.03, 37.54);
        var departure = new ComparisonRequest(a, List.of(b), "2099-01-01T20:30Z").departureInSeoul();
        var timed = providers.resolve(departure);
        var unknown = item(BUS.replace("service", "missing"));
        reply.set(new Response(200, routes(item(SUBWAY), unknown, item(BUS).replace("762", "920"),
                item(BUS).replace("762", "830"))));
        var row = service.compareOne(timed, a, b, departure);
        assertThat(received.get().body()).contains("209901020530");
        assertThat(row.provider()).isEqualTo("TMAP");
        assertThat(row.serviceStatus()).isEqualTo("OPERATING");
        assertThat(row.durationSeconds()).isEqualTo(830);
        assertThat(row.alternatives()).extracting(Route::durationSeconds).containsExactly(920);
        reply.set(new Response(200, routes(item(SUBWAY), unknown)));
        assertThat(timed.find(a, b).status()).isEqualTo(Status.SERVICE_UNKNOWN);
        reply.set(new Response(200, routes(item(SUBWAY))));
        assertThat(timed.find(a, b).status()).isEqualTo(Status.NOT_OPERATING);
        reply.set(new Response(401, "{}"));
        assertThat(timed.find(a, b).status()).isEqualTo(Status.UPSTREAM_ERROR);
        reply.set(new Response(429, "{}"));
        assertThat(timed.find(a, b).status()).isEqualTo(Status.RATE_LIMITED);
        reply.set(new Response(504, "{}"));
        assertThat(timed.find(a, b).status()).isEqualTo(Status.UPSTREAM_TIMEOUT);
    }

    @Test
    void sharesConcurrencyAndRollingBudgetAcrossRequests() {
        var clock = new java.util.concurrent.atomic.AtomicLong();
        var budget = new TransitProviderResolver.Budget(clock::get);
        for (int i = 0; i < 3; i++) assertThat(budget.acquire()).isTrue();
        assertThat(budget.acquire()).isFalse();
        for (int i = 0; i < 3; i++) budget.release();
        for (int i = 3; i < 10; i++) {
            assertThat(budget.acquire()).isTrue();
            budget.release();
        }
        assertThat(budget.acquire()).isFalse();
        clock.set(Duration.ofMinutes(1).toNanos());
        assertThat(budget.acquire()).isFalse();
        clock.set(Duration.ofDays(1).toNanos());
        assertThat(budget.acquire()).isTrue();
    }
}
