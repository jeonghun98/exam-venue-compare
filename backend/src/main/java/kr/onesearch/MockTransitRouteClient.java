package kr.onesearch;

import java.util.ArrayList;
import java.util.List;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.stereotype.Component;

@Component
@ConditionalOnProperty(name = "onesearch.transit.provider", havingValue = "mock", matchIfMissing = true)
class MockTransitRouteClient implements TransitRouteClient, PlaceSearch {
    private static final List<FoundPlace> SAMPLES = List.of(
            new FoundPlace("seoul", "서울역", 126.9723, 37.5559, "서울 중구 한강대로 405"),
            new FoundPlace("hongdae", "홍대입구역", 126.9237, 37.5572, "서울 마포구 양화로"),
            new FoundPlace("yeouido", "여의도역", 126.9244, 37.5216, "서울 영등포구 여의나루로"),
            new FoundPlace("gangnam", "강남역", 127.0276, 37.4979, "서울 강남구 강남대로"),
            new FoundPlace("sindorim", "신도림역", 126.8913, 37.5088, "서울 구로구 경인로"),
            new FoundPlace("yongsan", "용산역", 126.9648, 37.5298, "서울 용산구 한강대로"),
            new FoundPlace("coex", "코엑스", 127.0591, 37.5126, "서울 강남구 영동대로 513"),
            new FoundPlace("cafe-east", "샘플카페", 127.056, 37.508, "서울 강남구 테헤란로 401"),
            new FoundPlace("cafe-west", "샘플카페", 126.921, 37.552, "서울 마포구 서교동 340"),
            new FoundPlace("school", "샘플학교", 127.043, 37.501, "서울 강남구 역삼로 200"),
            new FoundPlace("hospital", "샘플병원", 126.947, 37.562, "서울 서대문구 신촌로 180"));

    public List<FoundPlace> search(String query, String type) {
        return SAMPLES.stream().filter(place -> type.equals("address")
                ? place.address().contains(query) : place.name().contains(query)).toList();
    }

    public String provider() {
        return "MOCK";
    }

    public Lookup find(Place origin, Place destination) {
        return switch (destination.id()) {
            case "no-route" -> Lookup.failed(Status.NO_ROUTE);
            case "timeout" -> Lookup.failed(Status.UPSTREAM_TIMEOUT);
            case "error" -> Lookup.failed(Status.UPSTREAM_ERROR);
            case "limited" -> Lookup.failed(Status.RATE_LIMITED);
            default -> sampleRoutes(origin, destination);
        };
    }

    Lookup scheduled(Place origin, Place destination, int seoulHour) {
        var lookup = find(origin, destination);
        if (lookup.status() != Status.OK) return lookup;
        return switch (seoulHour) {
            case 3 -> Lookup.failed(Status.NOT_OPERATING);
            case 4 -> Lookup.failed(Status.SERVICE_UNKNOWN);
            default -> lookup;
        };
    }

    private Lookup sampleRoutes(Place origin, Place destination) {
        // Synthetic durations depend on both endpoints. They are not timetable data.
        int travel = 600 + (int) (Math.hypot(origin.lng() - destination.lng(),
                origin.lat() - destination.lat()) * 8000);
        boolean transfer = destination.id().equals("hongdae") || destination.id().equals("gangnam");
        if (destination.id().equals("yeouido")) travel += 480;
        var faster = route(origin.name(), destination.name(), travel, transfer);
        var direct = route(origin.name(), destination.name(), travel + 540, false);
        return new Lookup(Status.OK, List.of(direct, faster));
    }

    private Route route(String origin, String destination, int travel, boolean transfer) {
        var legs = new ArrayList<Leg>();
        String start = origin + " 승차장";
        String end = destination + " 하차장";
        legs.add(new Leg(Mode.WALK, null, origin, start, 160));
        if (transfer) {
            legs.add(new Leg(Mode.SUBWAY, "샘플 지하철", start, "환승센터", travel / 2));
            legs.add(new Leg(Mode.BUS, "샘플 간선버스", "환승센터", end, travel - travel / 2));
        } else {
            legs.add(new Leg(Mode.SUBWAY, "샘플 직통선", start, end, travel));
        }
        legs.add(new Leg(Mode.WALK, null, end, destination, 120));
        return new Route(travel + 280, transfer ? 1 : 0, 280, List.copyOf(legs));
    }
}
