package kr.onesearch;

import java.net.URI;
import java.net.http.*;
import java.time.Duration;
import java.util.List;
import java.util.concurrent.CompletableFuture;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.runner.ApplicationContextRunner;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.context.annotation.Import;
import tools.jackson.databind.ObjectMapper;
import static org.assertj.core.api.Assertions.assertThat;

@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT, properties = {
        "server.address=127.0.0.1",
        "onesearch.transit.provider=kakao", "onesearch.experiment.enabled=true", "onesearch.experiment.budget=2",
        "onesearch.experiment.per-minute=1200", "onesearch.kakao.timeout=1s", "KAKAO_REST_API_KEY=synthetic"
})
@Import(KakaoComparisonApiTest.StubConfiguration.class)
class ChamberExperimentApiTest {
    @LocalServerPort int port;
    @Autowired ObjectMapper json;
    @Autowired KakaoComparisonApiTest.Stub stub;
    @Autowired ExperimentMeter meter;
    private final HttpClient http = HttpClient.newHttpClient();

    @BeforeEach void newRun() {
        // Keep one loopback server and JDK HTTP transport across test cases.
        stub.seen.clear();
        stub.replies.clear();
        meter.externalStarts = meter.localRejections = meter.upstreamLimits = meter.authFailures = 0;
        meter.stopped = null;
    }

    private HttpRequest request(boolean experiment) {
        var body = new ComparisonRequest(new Place("o","O",127.,36.), List.of(
                new Place("a","A",127.,37.),new Place("b","B",127.,38.),new Place("c","C",127.,39.)));
        var builder = HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + port + "/api/route-comparisons"));
        if (experiment) builder.header("X-OneSearch-Experiment", "1");
        return builder.header("Content-Type", "application/json")
                .POST(HttpRequest.BodyPublishers.ofString(json.writeValueAsString(body))).build();
    }

    private HttpResponse<String> post() throws Exception {
        return http.send(request(true), HttpResponse.BodyHandlers.ofString());
    }

    private HttpResponse<String> get(String path) throws Exception {
        return http.send(HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + port + path)).GET().build(),
                HttpResponse.BodyHandlers.ofString());
    }

    @ParameterizedTest @CsvSource({"429,0","400,-10","400,-11","401,0","403,0"})
    void terminalRejectionStopsMidBatchAndAnySubsequentSend(int status, int code) throws Exception {
        boolean auth = status == 401 || status == 403;
        stub.reply(status, "{\"code\":" + code + "}");
        var response = post();
        assertThat(response.statusCode()).isEqualTo(200);
        var headers = response.headers();
        assertThat(headers.firstValue("X-Experiment-External-Starts")).contains("1");
        assertThat(headers.firstValue("X-Experiment-Local-Rejections")).contains("0");
        assertThat(headers.firstValue("X-Experiment-Upstream-Limits")).contains(auth ? "0" : "1");
        assertThat(headers.firstValue("X-Experiment-Auth-Failures")).contains(auth ? "1" : "0");
        assertThat(headers.firstValue("X-Experiment-Skipped")).contains("2");
        assertThat(json.readTree(response.body()).path("results").size()).isEqualTo(1);
        assertThat(post().headers().firstValue("X-Experiment-External-Starts")).contains("0");
        assertThat(stub.seen).hasSize(1);
    }

    @Test void concurrentPostsShareOneAtomicAllowanceAndOrdinaryTrafficCannotSpendIt() throws Exception {
        assertThat(get("/api/places/search?query=test").statusCode()).isEqualTo(429);
        var ordinary = http.send(request(false), HttpResponse.BodyHandlers.ofString());
        assertThat(ordinary.headers().firstValue("X-Experiment-External-Starts")).isEmpty();
        assertThat(stub.seen).isEmpty();
        stub.reply(200, "{\"status\":\"NO_RESULTS\"}");
        stub.reply(200, "{\"status\":\"NO_RESULTS\"}");
        var first = http.sendAsync(request(true), HttpResponse.BodyHandlers.ofString());
        var second = http.sendAsync(request(true), HttpResponse.BodyHandlers.ofString());
        var responses = List.of(first.join(), second.join());
        assertThat(responses).allSatisfy(response -> {
            assertThat(response.statusCode()).isEqualTo(200);
            assertThat(response.headers().firstValue("Cache-Control")).contains("no-store");
        });
        assertThat(responses).extracting(r -> r.headers().firstValue("X-Experiment-External-Starts").orElseThrow())
                .containsExactlyInAnyOrder("2","0");
        assertThat(responses).extracting(r -> r.headers().firstValue("X-Experiment-Skipped").orElseThrow())
                .containsExactlyInAnyOrder("0","3");
        var setup = get("/api/chamber-experiment");
        assertThat(setup.headers().firstValue("Cache-Control")).contains("no-store");
        var state = json.readTree(setup.body());
        assertThat(state.path("externalStarts").asInt()).isEqualTo(2);
        assertThat(state.path("stopped").asString()).isEqualTo("LOCAL_LIMIT");
        assertThat(stub.seen).hasSize(2);
    }

    @Test void timeoutAndLocalBudgetRejectionCountOnlyActualStarts() throws Exception {
        stub.replies.add(new KakaoComparisonApiTest.Reply(200, "{\"status\":\"NO_RESULTS\"}", true));
        stub.reply(200, "{\"status\":\"NO_RESULTS\"}");
        var response = post();
        var results = json.readValue(response.body(), ComparisonController.Comparison.class).results();
        assertThat(results).extracting(ComparisonController.Result::status)
                .containsExactly(Status.UPSTREAM_TIMEOUT, Status.NO_ROUTE, Status.RATE_LIMITED);
        assertThat(response.headers().firstValue("X-Experiment-External-Starts")).contains("2");
        assertThat(response.headers().firstValue("X-Experiment-Local-Rejections")).contains("1");
        assertThat(response.headers().firstValue("X-Experiment-Upstream-Limits")).contains("0");
        assertThat(stub.seen).hasSize(2);
    }

    @Test void searchSharesConcurrencyAndMinuteAllowanceWithRoutes() throws Exception {
        // Exercise the same production client and loopback provider, with no experiment gate.
        var config = new KakaoTransitConfiguration();
        var web = config.kakaoWebClient(URI.create("http://127.0.0.1:" + stub.server.getAddress().getPort()),
                "synthetic", Duration.ofSeconds(2));
        var budget = new KakaoBudget(1, 2, System::nanoTime);
        var client = new KakaoTransitRouteClient(web, json, Duration.ofSeconds(2), budget, null);
        var o = new Place("a","A",127.,37.);
        var d = new Place("b","B",127.,38.);
        stub.replies.add(new KakaoComparisonApiTest.Reply(200, "{\"documents\":[]}", true));
        var searching = CompletableFuture.runAsync(() -> client.search("place", "keyword"));
        long deadline = System.nanoTime() + Duration.ofSeconds(2).toNanos();
        while (stub.seen.isEmpty() && System.nanoTime() < deadline) Thread.sleep(5);
        assertThat(stub.seen).hasSize(1);
        assertThat(client.find(o,d).status()).isEqualTo(Status.RATE_LIMITED);
        org.assertj.core.api.Assertions.assertThatThrownBy(searching::join).hasCauseInstanceOf(SearchFailure.class);
        stub.reply(200, "{\"status\":\"NO_RESULTS\"}");
        assertThat(client.find(o,d).status()).isEqualTo(Status.NO_ROUTE);
        assertThat(client.find(o,d).status()).isEqualTo(Status.RATE_LIMITED);
        assertThat(stub.seen).hasSize(2);
    }
}

class ExperimentIsolationTest {
    @ParameterizedTest
    @CsvSource({"prod,127.0.0.1,true", "production,127.0.0.1,true", "local,0.0.0.0,true",
            "local,127.0.0.1,", "local,127.0.0.1,false"})
    void experimentRequiresExplicitOptInOnLocalNonProductionServers(String profile, String address, String enabled) {
        var runner = new ApplicationContextRunner()
                .withUserConfiguration(ChamberExperimentController.class, ExperimentMeter.class)
                .withPropertyValues("server.address=" + address, "spring.profiles.active=" + profile);
        if (enabled != null) runner = runner.withPropertyValues("onesearch.experiment.enabled=" + enabled);
        runner.run(context -> {
            assertThat(context).hasNotFailed();
            assertThat(context).doesNotHaveBean(ExperimentMeter.class);
            assertThat(context).doesNotHaveBean(ChamberExperimentController.class);
        });
    }
}
