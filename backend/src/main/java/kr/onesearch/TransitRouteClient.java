package kr.onesearch;

import java.util.Comparator;
import java.util.List;

interface TransitRouteClient {
    String provider();
    Lookup find(Place origin, Place destination);
}

enum Status { OK, NO_ROUTE, NOT_OPERATING, SERVICE_UNKNOWN, UPSTREAM_TIMEOUT, UPSTREAM_ERROR, RATE_LIMITED }
enum Mode { WALK, BUS, SUBWAY }

record Leg(Mode mode, String lineName, String from, String to, Integer durationSeconds) {}

record Route(int durationSeconds, Integer transferCount, Integer walkSeconds, List<Leg> legs) {
    private static final Comparator<Integer> KNOWN_FIRST = Comparator.nullsLast(Comparator.naturalOrder());
    static final Comparator<Route> FASTEST = Comparator.comparingInt(Route::durationSeconds)
            .thenComparing(Route::transferCount, KNOWN_FIRST)
            .thenComparing(Route::walkSeconds, KNOWN_FIRST);
}

record Lookup(Status status, List<Route> routes) {
    static Lookup failed(Status status) {
        return new Lookup(status, List.of());
    }
}
