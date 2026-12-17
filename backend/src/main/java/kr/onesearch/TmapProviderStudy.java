package kr.onesearch;

import java.io.PrintStream;
import java.net.URI;
import java.time.DateTimeException;
import java.time.Duration;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import kr.onesearch.TmapTransitRouteClient.Operation;
import kr.onesearch.TmapTransitRouteClient.Result;
import tools.jackson.databind.ObjectMapper;

// Standalone CLI. The Spring application never constructs this study or reads its key.
public final class TmapProviderStudy {
    private static final Place FROM = new Place("from", "서울역", 126.9707, 37.5547);
    private static final Place TO = new Place("to", "홍대입구역", 126.9237, 37.5572);
    private static final DateTimeFormatter TIME = DateTimeFormatter.ofPattern("uuuuMMddHHmm", Locale.ROOT);
    private static final ObjectMapper JSON = new ObjectMapper();

    private record Slot(String day, LocalDateTime departure) {
        String searchDttm() { return TIME.format(departure); }
    }
    private record Plan(String mode, List<Slot> slots) {}
    private record Section(Mode mode, Integer lineId, Integer fromId, Integer toId, Integer seconds) {}
    private record Alternative(int durationSeconds, Integer transferCount, Integer walkSeconds,
                               List<Section> legs, List<String> service, Operation operation) {}
    private record Observation(String day, String searchDttm, String reqDttm, Status status,
                               Long latencyMillis, Integer waitSeconds, String actualDeparture,
                               int returnedCount, List<Alternative> routes) {}

    public static void main(String[] args) {
        System.exit(run(args, System.getenv(), TmapTransitRouteClient.ENDPOINT, System.out));
    }

    static int run(String[] args, Map<String, String> env, URI endpoint, PrintStream out) {
        Plan plan;
        try {
            plan = parse(args);
        } catch (DateTimeException | IllegalArgumentException e) {
            out.println("Usage: [--dry-run|--mock|--live] --weekday=YYYY-MM-DD --saturday=YYYY-MM-DD "
                    + "--sunday=YYYY-MM-DD --holiday=YYYY-MM-DD [--budget=1..9 (required for live)]");
            return 2;
        }
        boolean live = plan.mode.equals("live");
        if (live && (env.containsKey("CI") || !"true".equals(env.get("ONESEARCH_TMAP_ENABLED"))
                || env.getOrDefault("TMAP_APP_KEY", "").isBlank())) {
            out.println("Live requires ONESEARCH_TMAP_ENABLED=true and TMAP_APP_KEY outside CI.");
            return 2;
        }

        try {
            out.println(JSON.writeValueAsString(Map.of("mode", plan.mode, "plannedCalls", plan.slots.size(),
                    "maxExternalCalls", live ? plan.slots.size() : 0,
                    "searchDttmKst", plan.slots.stream().map(Slot::searchDttm).toList())));
            if (plan.mode.equals("dry-run")) return 0;
            var client = live ? new TmapTransitRouteClient(endpoint, env.get("TMAP_APP_KEY"), Duration.ofSeconds(5)) : null;
            var study = new TmapProviderStudy();
            for (var slot : plan.slots) {
                if (out.checkError()) return 1;
                long start = System.nanoTime();
                var result = live ? client.find(FROM, TO, slot.departure) : mock(slot);
                Long elapsed = live ? Duration.ofNanos(System.nanoTime() - start).toMillis() : null;
                out.println(JSON.writeValueAsString(study.observe(slot, result, elapsed)));
                if (result.lookup().status() != Status.OK && result.lookup().status() != Status.NO_ROUTE) return 1;
            }
            return out.checkError() ? 1 : 0;
        } catch (RuntimeException e) {
            out.println("Study stopped.");
            return 1;
        }
    }

    private static Plan parse(String[] args) {
        String mode = null;
        Integer budget = null;
        var dates = new HashMap<String, LocalDate>();
        for (String arg : args) {
            if (Set.of("--dry-run", "--mock", "--live").contains(arg) && mode == null) {
                mode = arg.substring(2);
            } else if (arg.matches("--budget=[1-9]") && budget == null) {
                budget = Integer.parseInt(arg.substring("--budget=".length()));
            } else if (arg.matches("--(weekday|saturday|sunday|holiday)=[0-9]{4}-[0-9]{2}-[0-9]{2}")) {
                var pair = arg.substring(2).split("=");
                var date = LocalDate.parse(pair[1]);
                if (date.getYear() < 1900 || dates.put(pair[0], date) != null) throw new IllegalArgumentException();
            } else throw new IllegalArgumentException();
        }
        if (new HashSet<>(dates.values()).size() != 4 || dates.get("weekday").getDayOfWeek().getValue() > 5
                || dates.get("saturday").getDayOfWeek().getValue() != 6
                || dates.get("sunday").getDayOfWeek().getValue() != 7
                || ("live".equals(mode) && budget == null)) throw new IllegalArgumentException();
        var slots = new ArrayList<Slot>();
        for (int hour : List.of(3, 7, 8, 14, 23)) slots.add(new Slot("weekday", dates.get("weekday").atTime(hour, 0)));
        slots.add(new Slot("saturday", dates.get("saturday").atTime(7, 0)));
        for (String day : List.of("saturday", "sunday", "holiday")) slots.add(new Slot(day, dates.get(day).atTime(8, 0)));
        return new Plan(mode == null ? "dry-run" : mode, budget == null ? slots : slots.subList(0, budget));
    }

    // IDs are local to a single run. Never echo arbitrary provider text into the terminal.
    private final Map<String, Integer> names = new HashMap<>();

    private Integer id(String name) {
        return name == null ? null : names.computeIfAbsent(name, ignored -> names.size() + 1);
    }

    private Observation observe(Slot slot, Result result, Long elapsed) {
        var routes = new ArrayList<Alternative>();
        for (var route : result.lookup().routes()) {
            var flags = result.availability().get(routes.size());
            var legs = route.legs().stream().map(leg -> new Section(leg.mode(), id(leg.lineName()),
                    id(leg.from()), id(leg.to()), leg.durationSeconds())).toList();
            routes.add(new Alternative(route.durationSeconds(), route.transferCount(), route.walkSeconds(),
                    legs, flags.service(), flags.operation()));
        }
        return new Observation(slot.day, slot.searchDttm(), result.reqDttm(), result.lookup().status(),
                elapsed, null, null, result.returnedCount(), routes);
    }

    private static Result mock(Slot slot) {
        int service = slot.departure.getHour() == 3 ? 0 : 1;
        return TmapRouteMapper.map(JSON.readTree("""
                {"metaData":{"plan":{"itineraries":[
                  {"totalTime":900,"transferCount":0,"totalWalkTime":120,"legs":[
                    {"mode":"WALK","sectionTime":120},
                    {"mode":"SUBWAY","route":"Sample","start":{"name":"A"},"end":{"name":"B"},
                     "sectionTime":780,"service":%d}]}
                ]}}}
                """.formatted(service)));
    }
}
