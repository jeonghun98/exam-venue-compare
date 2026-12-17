package kr.onesearch;

import static org.assertj.core.api.Assertions.assertThat;

import com.sun.net.httpserver.HttpServer;
import java.io.ByteArrayOutputStream;
import java.io.PrintStream;
import java.net.InetSocketAddress;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CopyOnWriteArrayList;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.ObjectMapper;

class TmapProviderStudyTest {
    private static final String DATES = "--weekday=2026-12-16 --saturday=2026-12-19 --sunday=2026-12-20 --holiday=2026-12-25";
    private final Map<String, String> env = new HashMap<>(Map.of("ONESEARCH_TMAP_ENABLED", "true", "TMAP_APP_KEY", "synthetic"));
    private final List<String> seen = new CopyOnWriteArrayList<>();
    private final ObjectMapper json = new ObjectMapper();
    private HttpServer stub;
    private volatile int status = 200;

    @BeforeEach
    void start() throws Exception {
        stub = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        stub.createContext("/", exchange -> {
            try (exchange) {
                seen.add(json.readTree(exchange.getRequestBody()).path("searchDttm").asString());
                var body = """
                        {"metaData":{"requestParameters":{"reqDttm":"20261215010000"},"plan":{"itineraries":[
                        {"totalTime":60,"legs":[{"mode":"BUS","route":"synthetic","service":1,
                        "start":{"name":"private"},"end":{"name":"destination"}}]}]}}}
                        """.getBytes(StandardCharsets.UTF_8);
                exchange.sendResponseHeaders(status, body.length);
                exchange.getResponseBody().write(body);
            }
        });
        stub.start();
    }

    @AfterEach
    void stop() { stub.stop(0); }

    private String run(String args, int expected) {
        var bytes = new ByteArrayOutputStream();
        var endpoint = URI.create("http://127.0.0.1:" + stub.getAddress().getPort());
        int result = TmapProviderStudy.run(args.split(" "), env, endpoint, new PrintStream(bytes));
        String output = bytes.toString(StandardCharsets.UTF_8);
        assertThat(output).doesNotContain("synthetic", "private", "destination", "metaData");
        assertThat(result).as(output).isEqualTo(expected);
        return output;
    }

    @Test
    void plansNineKoreanTimesAndMocksOnlyTheServiceChangeOffline() {
        assertThat(run(DATES, 0)).contains("\"plannedCalls\":9", "\"maxExternalCalls\":0",
                "202612160300", "202612160700", "202612160800", "202612161400", "202612162300",
                "202612190700", "202612190800", "202612200800", "202612250800");
        env.clear();
        var rows = run(DATES + " --mock", 0).lines().toList();
        assertThat(rows).hasSize(10);
        assertThat(rows.get(1)).contains("NOT_OPERATING", "\"waitSeconds\":null", "\"actualDeparture\":null");
        assertThat(rows.get(2)).contains("\"operation\":\"OPERATING\"", "\"latencyMillis\":null");
        assertThat(seen).isEmpty();
    }

    @Test
    void rejectsAmbiguousDatesFlagsAndUnapprovedLiveRunsBeforeDispatch() {
        for (String flags : List.of("", "--budget=0", "--budget=10", "--budget=1 --budget=2",
                "--budget=1 --mock", "--budget=1 --dry-run", "--budget=1 --key=synthetic")) {
            run(DATES + " --live " + flags, 2);
        }
        String args = DATES + " --live --budget=1";
        for (String date : List.of("2026-12-19", "2026-02-29", "1899-12-11", "2026-12-25")) {
            run(args.replace("2026-12-16", date), 2);
        }
        env.put("CI", "true");
        run(args, 2);
        env.remove("CI");
        env.remove("ONESEARCH_TMAP_ENABLED");
        run(args, 2);
        env.put("ONESEARCH_TMAP_ENABLED", "true");
        env.put("TMAP_APP_KEY", " ");
        run(args, 2);
        assertThat(seen).isEmpty();
    }

    @Test
    void capsRequestsAndOnlyPrintsSummaries() {
        var output = run(DATES + " --live --budget=2", 0);
        assertThat(seen).containsExactly("202612160300", "202612160700");
        assertThat(output).contains("\"lineId\":1", "20261215010000", "\"maxExternalCalls\":2");
    }

    @Test
    void stopsImmediatelyWithoutRetry() {
        for (int code : List.of(401, 403, 429, 500)) {
            status = code;
            assertThat(run(DATES + " --live --budget=9", 1))
                    .contains(code == 429 ? "RATE_LIMITED" : "UPSTREAM_ERROR");
            assertThat(seen).containsExactly("202612160300");
            seen.clear();
        }
    }
}
