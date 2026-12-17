package kr.onesearch;

import java.time.Duration;
import java.time.OffsetDateTime;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.function.BiFunction;
import java.util.function.LongSupplier;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

@Component
final class TransitProviderResolver {
    private final TransitRouteClient general;
    private final TmapTransitRouteClient tmap;
    private final Budget budget;

    @Autowired
    TransitProviderResolver(TransitRouteClient general,
            @Value("${ONESEARCH_TMAP_ENABLED:false}") boolean enabled,
            @Value("${ONESEARCH_TMAP_COMPARISON_ENABLED:false}") boolean comparisons,
            @Value("${TMAP_APP_KEY:}") String key) {
        this(general, enabled && comparisons && !key.isBlank() && general.provider().equals("KAKAO")
                ? new TmapTransitRouteClient(TmapTransitRouteClient.ENDPOINT, key, Duration.ofSeconds(5))
                : null, new Budget(System::nanoTime));
    }

    TransitProviderResolver(TransitRouteClient general, TmapTransitRouteClient tmap, Budget budget) {
        this.general = general;
        this.tmap = tmap;
        this.budget = budget;
    }

    TransitRouteClient resolve(OffsetDateTime departure) {
        if (departure == null) return general;
        if (general instanceof MockTransitRouteClient mock)
            return new Scheduled("MOCK", (from, to) -> mock.scheduled(from, to, departure.getHour()));
        if (tmap == null)
            throw new IllegalArgumentException("현재 출발시간 지정을 지원하지 않습니다. 기본 예상 경로를 선택해 주세요.");
        return new Scheduled("TMAP", (from, to) -> {
            if (!budget.acquire()) return Lookup.failed(Status.RATE_LIMITED);
            try {
                return operating(tmap.find(from, to, departure.toLocalDateTime()));
            } finally {
                budget.release();
            }
        });
    }

    private record Scheduled(String provider, BiFunction<Place, Place, Lookup> search) implements TransitRouteClient {
        public Lookup find(Place origin, Place destination) { return search.apply(origin, destination); }
    }

    private static Lookup operating(TmapTransitRouteClient.Result result) {
        var lookup = result.lookup();
        if (lookup.status() != Status.OK) return lookup;
        var routes = new ArrayList<Route>();
        boolean unknown = false;
        for (int i = 0; i < lookup.routes().size(); i++) {
            switch (result.availability().get(i).operation()) {
                case OPERATING -> routes.add(lookup.routes().get(i));
                case UNKNOWN -> unknown = true;
                case NOT_OPERATING -> { }
            }
        }
        if (routes.isEmpty()) return Lookup.failed(unknown ? Status.SERVICE_UNKNOWN : Status.NOT_OPERATING);
        return new Lookup(Status.OK, routes);
    }

    // A rolling 24-hour window also caps every 60-second window at ten starts.
    // Process-local, independent of the opt-in study CLI.
    static final class Budget {
        private final LongSupplier clock;
        private final ArrayDeque<Long> starts = new ArrayDeque<>();
        private int active;

        Budget(LongSupplier clock) { this.clock = clock; }

        synchronized boolean acquire() {
            long now = clock.getAsLong();
            while (!starts.isEmpty() && now - starts.peekFirst() >= Duration.ofDays(1).toNanos()) starts.removeFirst();
            if (active >= 3 || starts.size() >= 10) return false;
            starts.addLast(now);
            active++;
            return true;
        }

        synchronized void release() { active--; }
    }
}
