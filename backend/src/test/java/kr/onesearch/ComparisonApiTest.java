package kr.onesearch;

import static org.assertj.core.api.Assertions.assertThat;

import java.net.URI;
import java.net.http.*;
import java.util.List;
import java.util.stream.Stream;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.MethodSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;
import tools.jackson.databind.ObjectMapper;

@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT, properties = "onesearch.transit.provider=mock")
class ComparisonApiTest {
    @LocalServerPort int port;
    @Autowired ObjectMapper json;
    private static final Place SEOUL = new Place("seoul", "서울역", 126.9723, 37.5559);
    private static final Place HONGDAE = new Place("hongdae", "홍대입구역", 126.9237, 37.5572);
    private static final Place YEOUIDO = new Place("yeouido", "여의도역", 126.9244, 37.5216);

    private HttpResponse<String> post(String body) throws Exception {
        var uri = URI.create("http://127.0.0.1:" + port + "/api/route-comparisons");
        var request = HttpRequest.newBuilder(uri).header("Content-Type", "application/json")
                .POST(HttpRequest.BodyPublishers.ofString(body)).build();
        return HttpClient.newHttpClient().send(request, HttpResponse.BodyHandlers.ofString());
    }

    @Test
    void returnsFastestRepresentativeWithConnectedLegsInInputOrder() throws Exception {
        var response = post(json.writeValueAsString(new ComparisonRequest(SEOUL, List.of(YEOUIDO, HONGDAE))));
        assertThat(response.statusCode()).isEqualTo(200);
        var rows = json.readTree(response.body()).get("results");
        assertThat(rows.size()).isEqualTo(2);
        assertThat(rows.get(0).get("destinationId").asString()).isEqualTo("yeouido");
        var row = rows.get(1);
        assertThat(row.get("provider").asString()).isEqualTo("MOCK");
        assertThat(row.get("status").asString()).isEqualTo("OK");
        assertThat(row.get("transferCount").asInt()).isEqualTo(1);
        assertThat(row.get("durationSeconds").asInt()).isLessThan(rows.get(0).get("durationSeconds").asInt());
        int duration = 0, walk = 0;
        String from = SEOUL.name();
        for (var leg : row.get("legs")) {
            assertThat(leg.get("from").asString()).isEqualTo(from);
            from = leg.get("to").asString();
            duration += leg.get("durationSeconds").asInt();
            if (leg.get("mode").asString().equals("WALK")) walk += leg.get("durationSeconds").asInt();
        }
        assertThat(from).isEqualTo(HONGDAE.name());
        assertThat(row.get("durationSeconds").asInt()).isEqualTo(duration);
        assertThat(row.get("walkSeconds").asInt()).isEqualTo(walk);
    }

    @Test
    void isolatesEveryFailureIncludingWhenAllDestinationsFail() throws Exception {
        var failures = List.of(new Place("no-route","외곽",126.8,37.6), new Place("timeout","지연",127.1,37.6),
                new Place("error","오류",127.1,37.5), new Place("limited","한도",127.1,37.4));
        var expected = List.of("NO_ROUTE", "UPSTREAM_TIMEOUT", "UPSTREAM_ERROR", "RATE_LIMITED");
        for (var places : List.of(failures, Stream.concat(failures.stream(), Stream.of(HONGDAE)).toList())) {
            var response = post(json.writeValueAsString(new ComparisonRequest(SEOUL, places)));
            assertThat(response.statusCode()).isEqualTo(200);
            var rows = json.readTree(response.body()).get("results");
            assertThat(rows.size()).isEqualTo(places.size());
            for (int i = 0; i < failures.size(); i++) {
                var row = rows.get(i);
                assertThat(row.get("destinationId").asString()).isEqualTo(failures.get(i).id());
                assertThat(row.get("status").asString()).isEqualTo(expected.get(i));
                for (String key : List.of("durationSeconds", "walkSeconds", "transferCount"))
                    assertThat(row.get(key).isNull()).isTrue();
                assertThat(row.get("legs").size()).isZero();
            }
            if (places.size() == 5) assertThat(rows.get(4).get("status").asString()).isEqualTo("OK");
        }
    }

    static Stream<ComparisonRequest> invalidInputs() {
        return Stream.of(new ComparisonRequest(null, List.of(HONGDAE, YEOUIDO)),
                new ComparisonRequest(SEOUL, List.of(HONGDAE)),
                new ComparisonRequest(SEOUL, List.of(HONGDAE,YEOUIDO,HONGDAE,YEOUIDO,HONGDAE,YEOUIDO)),
                new ComparisonRequest(SEOUL, List.of(SEOUL,HONGDAE)),
                new ComparisonRequest(SEOUL, List.of(HONGDAE,new Place("other","별칭",HONGDAE.lng(),HONGDAE.lat()))),
                new ComparisonRequest(SEOUL, List.of(HONGDAE,new Place("hongdae","중복",120.0,30.0))),
                new ComparisonRequest(SEOUL, List.of(HONGDAE,new Place("x"," ",120.0,30.0))),
                new ComparisonRequest(SEOUL, List.of(HONGDAE,new Place("x","위도",120.0,91.0))),
                new ComparisonRequest(SEOUL, List.of(HONGDAE,new Place("x","경도",-181.0,30.0))),
                new ComparisonRequest(SEOUL, List.of(HONGDAE,new Place("x","누락",null,30.0))));
    }

    @ParameterizedTest @MethodSource("invalidInputs")
    void rejectsInvalidInput(ComparisonRequest input) throws Exception {
        var response = post(json.writeValueAsString(input));
        assertThat(response.statusCode()).isEqualTo(400);
        assertThat(json.readTree(response.body()).get("message").asString()).isNotBlank();
    }

    @Test
    void ranksKnownMetricsBeforeMissingValuesForEqualDurations() {
        var best = new Route(102, 0, 9, List.of());
        var tied = List.of(new Route(102, null, 0, List.of()), new Route(102, 0, null, List.of()),
                new Route(102, 1, 0, List.of()), new Route(103, 0, 0, List.of()), best);
        assertThat(tied.stream().min(Route.FASTEST)).contains(best);
    }

    @Test
    void checksAvailabilityAtKoreanTimeAndKeepsPartialFailures() throws Exception {
        var places = List.of(HONGDAE, new Place("timeout", "지연", 127.1, 37.6));
        for (String hour : List.of("03", "04", "07")) {
            String departure = "2099-02-01T" + hour + ":30:00+09:00";
            var response = post(json.writeValueAsString(new ComparisonRequest(SEOUL, places, departure)));
            assertThat(response.statusCode()).isEqualTo(200);
            assertThat(response.headers().firstValue("Cache-Control")).contains("no-store");
            var results = json.readTree(response.body()).path("results");
            for (var row : results) {
                assertThat(row.path("requestedDepartureAt").asString()).isEqualTo(departure);
                assertThat(row.path("timeBasis").asString()).isEqualTo("SERVICE_CHECKED");
                assertThat(row.path("provider").asString()).isEqualTo("MOCK");
            }
            assertThat(results.get(1).path("status").asString()).isEqualTo("UPSTREAM_TIMEOUT");
            var first = results.get(0);
            assertThat(first.path("status").asString()).isEqualTo(switch (hour) {
                case "03" -> "NOT_OPERATING";
                case "04" -> "SERVICE_UNKNOWN";
                default -> "OK";
            });
            assertThat(first.path("serviceStatus").asString()).isEqualTo(switch (hour) {
                case "03" -> "NOT_OPERATING";
                case "04" -> "UNKNOWN";
                default -> "OPERATING";
            });
            assertThat(first.path("alternatives").size()).isEqualTo(hour.equals("07") ? 1 : 0);
            assertThat(first.path("durationSeconds").isNull()).isEqualTo(!hour.equals("07"));
        }
    }

    @Test
    void normalizesOtherOffsetsAcrossMidnightAndRejectsInvalidTimes() throws Exception {
        var places = List.of(HONGDAE, YEOUIDO);
        var response = post(json.writeValueAsString(new ComparisonRequest(SEOUL, places, "2099-01-01T15:00Z")));
        var first = json.readTree(response.body()).path("results").get(0);
        assertThat(first.path("requestedDepartureAt").asString()).isEqualTo("2099-01-02T00:00:00+09:00");
        for (String invalid : List.of("", "2099-02-29T09:00Z", "2099-02-01T24:10Z",
                "2099-02-01T13:00", "2099-02-01T13:00:01+09:00", "1999-01-01T00:00+09:00",
                "9999-12-31T23:59Z")) {
            var error = post(json.writeValueAsString(new ComparisonRequest(SEOUL, places, invalid)));
            assertThat(error.statusCode()).as(invalid).isEqualTo(400);
            assertThat(json.readTree(error.body()).path("message").asString()).isNotBlank();
        }
    }
}
