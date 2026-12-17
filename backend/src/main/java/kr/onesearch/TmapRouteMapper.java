package kr.onesearch;

import java.util.ArrayList;
import java.util.List;
import kr.onesearch.TmapTransitRouteClient.Availability;
import kr.onesearch.TmapTransitRouteClient.Operation;
import kr.onesearch.TmapTransitRouteClient.Result;
import tools.jackson.databind.JsonNode;

final class TmapRouteMapper {
    private TmapRouteMapper() {}

    static Result map(JsonNode body) {
        // The documented no-route codes can arrive with HTTP 200.
        var code = body.path("status").path("resultCode").asString("");
        if (code.matches("1[1-4]")) return Result.failed(Status.NO_ROUTE);
        var metadata = body.path("metaData");
        var itineraries = metadata.path("plan").path("itineraries");
        if (!itineraries.isArray()) return Result.failed(Status.UPSTREAM_ERROR);
        String requestTime = text(metadata.path("requestParameters").path("reqDttm"));
        if (requestTime != null && !requestTime.matches("[0-9]{14}")) requestTime = null;

        var routes = new ArrayList<Route>();
        var availability = new ArrayList<Availability>();
        for (var item : itineraries) {
            var service = new ArrayList<String>();
            var route = route(item, service);
            if (route == null) continue;
            routes.add(route);
            var operation = service.contains("0") ? Operation.NOT_OPERATING
                    : service.contains("?") ? Operation.UNKNOWN : Operation.OPERATING;
            availability.add(new Availability(operation, List.copyOf(service)));
        }
        var status = itineraries.isEmpty() ? Status.NO_ROUTE : routes.isEmpty() ? Status.UPSTREAM_ERROR : Status.OK;
        return new Result(new Lookup(status, List.copyOf(routes)), itineraries.size(),
                List.copyOf(availability), requestTime);
    }

    private static Route route(JsonNode item, List<String> service) {
        var total = number(item.path("totalTime"));
        var steps = item.path("legs");
        if (total == null || total == 0 || !steps.isArray()) return null;
        var legs = new ArrayList<Leg>();
        for (var step : steps) {
            var mode = switch (step.path("mode").asString("")) {
                case "BUS" -> Mode.BUS;
                case "SUBWAY" -> Mode.SUBWAY;
                case "WALK" -> Mode.WALK;
                default -> null;
            };
            if (mode == null) return null;
            var from = text(step.path("start").path("name"));
            var to = text(step.path("end").path("name"));
            String line = null;
            if (mode != Mode.WALK) {
                line = text(step.path("route"));
                if (line == null || from == null || to == null) return null;
                // lane[] describes alternative lines, not the selected leg.
                var flag = number(step.path("service"));
                service.add(flag != null && flag <= 1 ? flag.toString() : "?");
            }
            legs.add(new Leg(mode, line, from, to, number(step.path("sectionTime"))));
        }
        if (service.isEmpty()) return null;
        return new Route(total, number(item.path("transferCount")), number(item.path("totalWalkTime")),
                List.copyOf(legs));
    }

    private static String text(JsonNode value) {
        return value.isString() && !value.asString().isBlank() ? value.asString() : null;
    }

    private static Integer number(JsonNode value) {
        return value.isIntegralNumber() && value.canConvertToInt() && value.intValue() >= 0 ? value.intValue() : null;
    }
}
