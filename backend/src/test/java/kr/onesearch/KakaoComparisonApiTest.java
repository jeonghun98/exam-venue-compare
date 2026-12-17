package kr.onesearch;

import static org.assertj.core.api.Assertions.assertThat;

import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;
import java.io.IOException;
import java.net.InetSocketAddress;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Queue;
import java.util.concurrent.ConcurrentLinkedQueue;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.Executors;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Import;
import org.springframework.context.annotation.Primary;
import tools.jackson.databind.ObjectMapper;

@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT, properties = {
        "server.address=127.0.0.1", "ONESEARCH_TMAP_COMPARISON_ENABLED=false",
        "onesearch.transit.provider=kakao", "onesearch.kakao.comparison-parallelism=1", "onesearch.kakao.timeout=2s", "KAKAO_REST_API_KEY=synthetic-test-token"
})
@Import(KakaoComparisonApiTest.StubConfiguration.class)
class KakaoComparisonApiTest {
    private static final Place ORIGIN = new Place("o", "출발", 126.97, 37.55);
    private static final List<Place> PLACES = List.of(new Place("a", "첫 후보", 126.90, 37.50),
            new Place("b", "둘째 후보", 127.02, 37.49), new Place("c", "셋째 후보", 127.03, 37.54),
            new Place("d", "넷째 후보", 127.04, 37.52), new Place("e", "다섯째 후보", 127.05, 37.51));
    // All provider payloads below are invented fixtures.
    private static final String ROUTES = """
            {"status":"OK","routes":[
              {"properties":{"totalTime":310,"transfers":0}},
              {"properties":{"totalTime":301,"transfers":1},"steps":[
                {"properties":{"type":"WALKING","time":16}},
                {"properties":{"type":"BUS","time":131,"stops":[{"name":"정류장 가"},{"name":"정류장 나"}],
                  "vehicles":[{"name":"가상 1"},{"name":"가상 2"}]}},
                {"properties":{"type":"SUBWAY","time":130,"stops":[{"name":"역 나"},{"name":"역 다"}],
                  "vehicles":[{"name":"가상선"}]}},
                {"properties":{"type":"WALKING","time":24}}]}]}
            """;
    private static final String NO_RESULTS = "{\"status\":\"NO_RESULTS\"}";
    @LocalServerPort int port;
    @Autowired ObjectMapper json;
    @Autowired Stub stub;

    @TestConfiguration(proxyBeanMethods = false)
    static class StubConfiguration {
        @Bean Stub stub() throws IOException { return new Stub(); }
        @Bean @Primary URI loopbackKakaoUri(Stub stub) {
            return URI.create("http://127.0.0.1:" + stub.server.getAddress().getPort());
        }
    }

    record Reply(int status, String json, boolean pauseBody) {}
    record Seen(String method, URI uri, String authorization) {}

    static class Stub implements AutoCloseable {
        final HttpServer server;
        final Queue<Reply> replies = new ConcurrentLinkedQueue<>();
        final List<Seen> seen = new CopyOnWriteArrayList<>();
        private final java.util.concurrent.ExecutorService executor = Executors.newCachedThreadPool();

        Stub() throws IOException {
            server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
            server.createContext("/", this::handle);
            server.setExecutor(executor);
            server.start();
        }

        void reply(int status, String body) { replies.add(new Reply(status, body, false)); }

        void handle(HttpExchange exchange) throws IOException {
            try (exchange) {
                seen.add(new Seen(exchange.getRequestMethod(), exchange.getRequestURI(),
                        exchange.getRequestHeaders().getFirst("Authorization")));
                var reply = replies.remove();
                byte[] body = reply.json().getBytes(StandardCharsets.UTF_8);
                exchange.getResponseHeaders().set("Content-Type", "application/json");
                exchange.sendResponseHeaders(reply.status(), body.length);
                if (reply.pauseBody()) {
                    exchange.getResponseBody().write(body, 0, 1);
                    exchange.getResponseBody().flush();
                    try { Thread.sleep(3000); }
                    catch (InterruptedException e) { Thread.currentThread().interrupt(); return; }
                }
                int offset = reply.pauseBody() ? 1 : 0;
                exchange.getResponseBody().write(body, offset, body.length - offset);
            }
        }

        public void close() {
            server.stop(0);
            executor.shutdownNow();
        }
    }

    @Test
    void normalServerRejectsExperimentSetupAndComparisonHeadersWithoutSending() throws Exception {
        var http = HttpClient.newHttpClient();
        String base = "http://127.0.0.1:" + port + "/api/";
        var setup = HttpRequest.newBuilder(URI.create(base + "chamber-experiment")).GET().build();
        assertThat(http.send(setup, HttpResponse.BodyHandlers.discarding()).statusCode()).isEqualTo(404);
        var body = json.writeValueAsString(new ComparisonRequest(ORIGIN, PLACES));
        var post = HttpRequest.newBuilder(URI.create(base + "route-comparisons"))
                .header("X-OneSearch-Experiment", "1").header("Content-Type", "application/json")
                .POST(HttpRequest.BodyPublishers.ofString(body)).build();
        assertThat(http.send(post, HttpResponse.BodyHandlers.discarding()).statusCode()).isBetween(400,499);
        assertThat(stub.seen).isEmpty();
    }

    @Test
    void searchesNamesAndAddressesWithWgs84AndKeepsUpstreamErrorsDistinct() throws Exception {
        String docs = """
                {"documents":[{"id":"12","place_name":"검색 장소","address_name":"서울 합성로",
                 "road_address_name":"도로명 키워드","road_address":{"address_name":"도로명 주소"},
                 "x":"126.91","y":"37.5"},
                 {"id":"13","place_name":"검색 장소","address_name":"서울 지번","road_address_name":"",
                 "road_address":null,"address":{"address_name":"상세 지번"},"x":"126.92","y":"37.51"},{"x":"nan","y":"-", "place_name":"손상"}]}
                """;
        for (var type : List.of("keyword", "address")) {
            stub.reply(200, docs);
            String encoded = java.net.URLEncoder.encode("합성 & A+B", StandardCharsets.UTF_8);
            var reply = search(type, encoded);
            assertThat(reply.statusCode()).isEqualTo(200);
            var places = json.readTree(reply.body()).path("places");
            assertThat(places.size()).isEqualTo(2);
            var place = places.get(0);
            assertThat(place.path("address").asString()).isEqualTo(type.equals("keyword") ? "도로명 키워드" : "도로명 주소");
            assertThat(places.get(1).path("address").asString()).isEqualTo(type.equals("keyword") ? "서울 지번" : "상세 지번");
            assertThat(place.path("lng").asDouble()).isEqualTo(126.91);
            assertThat(place.path("name").asString()).isEqualTo(type.equals("keyword") ? "검색 장소" : "서울 합성로");
            var call = stub.seen.get(stub.seen.size() - 1);
            assertThat(call.uri().getPath()).isEqualTo("/v2/local/search/" + type + ".json");
            assertThat(call.uri().getRawQuery()).contains("%26", "%2B");
        }
        stub.reply(429, "{}");
        assertThat(search("keyword", "x").statusCode()).isEqualTo(429);
        assertThat(search("invalid", "x").statusCode()).isEqualTo(400);
        assertThat(stub.seen).hasSize(3);
    }

    private HttpResponse<String> search(String type, String encoded) throws Exception {
        var uri = URI.create("http://127.0.0.1:" + port + "/api/places/search?type=" + type + "&query=" + encoded);
        return HttpClient.newHttpClient().send(HttpRequest.newBuilder(uri).GET().build(), HttpResponse.BodyHandlers.ofString());
    }

    @BeforeEach
    void reset() {
        stub.replies.clear();
        stub.seen.clear();
    }

    private List<ComparisonController.Result> compare(int count) throws Exception {
        var input = new ComparisonRequest(ORIGIN, PLACES.subList(0, count));
        var url = URI.create("http://127.0.0.1:" + port + "/api/route-comparisons");
        var request = HttpRequest.newBuilder(url).header("Content-Type", "application/json")
                .POST(HttpRequest.BodyPublishers.ofString(json.writeValueAsString(input))).build();
        var response = HttpClient.newHttpClient().send(request, HttpResponse.BodyHandlers.ofString());
        assertThat(response.statusCode()).isEqualTo(200);
        assertThat(response.headers().firstValue("Cache-Control")).contains("no-store");
        assertThat(stub.seen).hasSize(count);
        return json.readValue(response.body(), ComparisonController.Comparison.class).results();
    }

    @Test
    void isolatesSlowBodyAndNoRouteFromSuccessfulRepresentative() throws Exception {
        stub.reply(200, NO_RESULTS);
        stub.replies.add(new Reply(200, ROUTES, true));
        stub.reply(200, ROUTES);
        var rows = compare(3);
        assertThat(rows).extracting(ComparisonController.Result::status)
                .containsExactly(Status.NO_ROUTE, Status.UPSTREAM_TIMEOUT, Status.OK);
        assertThat(rows).extracting(ComparisonController.Result::destinationId).containsExactly("a", "b", "c");
        assertThat(rows).extracting(ComparisonController.Result::provider).containsOnly("KAKAO");
        for (var failed : rows.subList(0, 2)) {
            assertThat(failed.alternatives()).isEmpty();
            assertThat(failed.legs()).isEmpty();
            assertThat(failed.durationSeconds()).isNull();
            assertThat(failed.walkSeconds()).isNull();
            assertThat(failed.transferCount()).isNull();
        }
        var success = rows.get(2);
        assertThat(success.alternatives()).containsExactly(new Route(310, 0, null, List.of()));
        assertThat(stub.seen).hasSize(3);
        assertThat(success.durationSeconds()).isEqualTo(301);
        assertThat(success.transferCount()).isEqualTo(1);
        assertThat(success.walkSeconds()).isEqualTo(40);
        assertThat(success.legs()).containsExactly(
                new Leg(Mode.WALK, null, null, null, 16),
                new Leg(Mode.BUS, "가상 1 / 가상 2", "정류장 가", "정류장 나", 131),
                new Leg(Mode.SUBWAY, "가상선", "역 나", "역 다", 130),
                new Leg(Mode.WALK, null, null, null, 24));
        for (int i = 0; i < 3; i++) {
            var call = stub.seen.get(i);
            assertThat(call.method()).isEqualTo("GET");
            assertThat(call.uri().getPath()).isEqualTo("/v2/routing/publictraffic");
            var destination = PLACES.get(i);
            assertThat(call.uri().getQuery().split("&")).containsExactlyInAnyOrder(
                    "start_x=" + ORIGIN.lng(), "start_y=" + ORIGIN.lat(),
                    "end_x=" + destination.lng(), "end_y=" + destination.lat());
            assertThat(call.authorization()).isEqualTo("KakaoAK synthetic-test-token");
        }
    }

    @Test
    void distinguishesMissingMetricsFromProvidedZero() throws Exception {
        stub.reply(200, """
                {"status":"OK","routes":[{"properties":{"totalTime":90},"steps":[
                  {"properties":{"type":"WALKING","time":5}},
                  {"properties":{"type":"WALKING","stops":[{"name":"가상 정류장"}]}}]}]}
                """);
        stub.reply(200, """
                {"status":"OK","routes":[{"properties":{"totalTime":90,"transfers":0},"steps":[
                  {"properties":{"type":"BUS","time":90}}]}]}
                """);
        stub.reply(200, "{\"status\":\"OK\",\"routes\":[{\"properties\":{\"totalTime\":100}}]}");
        var rows = compare(3);
        assertThat(rows).extracting(ComparisonController.Result::status).containsOnly(Status.OK);
        assertThat(rows.get(0).walkSeconds()).isNull();
        assertThat(rows.get(0).transferCount()).isNull();
        assertThat(rows.get(0).legs().get(1)).isEqualTo(new Leg(Mode.WALK, null, "가상 정류장", null, null));
        assertThat(rows.get(1).transferCount()).isZero();
        assertThat(rows.get(1).walkSeconds()).isZero();
        assertThat(rows.get(1).legs().get(0).lineName()).isNull();
        assertThat(rows.get(2).legs()).isEmpty();
        assertThat(rows.get(2).alternatives()).isEmpty();
        assertThat(rows.get(2).walkSeconds()).isNull();
    }

    @Test
    void mapsNodeStatusAndEmptyArray() throws Exception {
        for (String status : List.of("STARTNODES_NULL", "ENDNODES_NULL", "EQUAL_POINTS", "INVALID_REQUEST")) {
            stub.reply(200, "{\"status\":\"" + status + "\"}");
        }
        stub.reply(200, "{\"status\":\"OK\",\"routes\":[]}");
        assertThat(compare(5)).extracting(ComparisonController.Result::status).containsExactly(
                Status.NO_ROUTE, Status.NO_ROUTE, Status.UPSTREAM_ERROR, Status.UPSTREAM_ERROR, Status.NO_ROUTE);
    }

    @Test
    void mapsHttpFailuresByStatusBeforeBody() throws Exception {
        stub.replies.add(new Reply(429, "quota", true));
        stub.reply(503, NO_RESULTS);
        stub.replies.add(new Reply(401, ROUTES, true));
        stub.reply(408, "timeout");
        stub.reply(504, "");
        assertThat(compare(5)).extracting(ComparisonController.Result::status).containsExactly(
                Status.RATE_LIMITED, Status.UPSTREAM_ERROR, Status.UPSTREAM_ERROR, Status.UPSTREAM_TIMEOUT, Status.UPSTREAM_TIMEOUT);
    }

    @Test
    void mapsDocumentedKakaoErrorCodes() throws Exception {
        for (int code : new int[]{-10, -11, -603, -7}) stub.reply(400, "{\"code\":" + code + "}");
        assertThat(compare(4)).extracting(ComparisonController.Result::status).containsExactly(
                Status.RATE_LIMITED, Status.RATE_LIMITED, Status.UPSTREAM_TIMEOUT, Status.UPSTREAM_ERROR);
    }

    @ParameterizedTest
    @ValueSource(strings = {"not-json", "{}", "{\"status\":\"OK\"}", "{\"status\":\"unexpected\"}",
            "{\"status\":\"OK\",\"routes\":[{\"properties\":{\"transfers\":0}}]}"})
    void rejectsMalformedSuccessWithoutLosingAValidDestination(String malformed) throws Exception {
        stub.reply(200, malformed);
        stub.reply(200, ROUTES);
        assertThat(compare(2)).extracting(ComparisonController.Result::status)
                .containsExactly(Status.UPSTREAM_ERROR, Status.OK);
    }

    @Test
    void skipsUnusableCandidatesBeforeSelectingTheRepresentative() throws Exception {
        stub.reply(200, """
                {"status":"OK","routes":[{"properties":{"totalTime":-2}},
                  {"properties":{"totalTime":2.5}},{"properties":{"totalTime":2},"steps":[{"properties":{"type":"FERRY"}}]},
                  {"properties":{"totalTime":901,"transfers":0}},{"properties":{"totalTime":900}},
                  {"properties":{"totalTime":900,"transfers":1}}]}
                """);
        stub.reply(200, NO_RESULTS);
        var row = compare(2).get(0);
        assertThat(row.status()).isEqualTo(Status.OK);
        assertThat(row.durationSeconds()).isEqualTo(900);
        assertThat(row.transferCount()).isEqualTo(1);
        assertThat(row.alternatives()).containsExactly(new Route(900, null, null, List.of()), new Route(901, 0, null, List.of()));
    }

    @Test
    void rejectsTimedRequestsWithoutFallingBackToKakao() throws Exception {
        var input = new ComparisonRequest(ORIGIN, PLACES, "2099-02-01T07:00:00+09:00");
        var url = URI.create("http://127.0.0.1:" + port + "/api/route-comparisons");
        var request = HttpRequest.newBuilder(url).header("Content-Type", "application/json")
                .POST(HttpRequest.BodyPublishers.ofString(json.writeValueAsString(input))).build();
        var response = HttpClient.newHttpClient().send(request, HttpResponse.BodyHandlers.ofString());
        assertThat(response.statusCode()).isEqualTo(400);
        assertThat(response.body()).contains("지원하지 않습니다");
        assertThat(stub.seen).isEmpty();
    }
}
