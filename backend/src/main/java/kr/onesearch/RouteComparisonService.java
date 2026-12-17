package kr.onesearch;

import java.time.OffsetDateTime;
import java.time.format.DateTimeFormatter;
import java.util.List;
import kr.onesearch.ComparisonController.Comparison;
import kr.onesearch.ComparisonController.Result;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;
import reactor.core.publisher.Flux;
import reactor.core.publisher.Mono;
import reactor.core.scheduler.Schedulers;

@Service
class RouteComparisonService {
    private final TransitProviderResolver providers;
    private final int parallel;

    RouteComparisonService(TransitProviderResolver providers,
            @Value("${onesearch.kakao.comparison-parallelism:3}") int parallel) {
        if (parallel < 1 || parallel > 5) throw new IllegalArgumentException("Comparison parallelism must be 1..5");
        this.parallel = parallel;
        this.providers = providers;
    }

    Comparison compare(ComparisonRequest request, OffsetDateTime departure) {
        var client = providers.resolve(departure);
        var results = Flux.fromIterable(request.destinations())
                .flatMapSequential(destination -> Mono.fromCallable(
                                () -> compareOne(client, request.origin(), destination, departure))
                        .subscribeOn(Schedulers.boundedElastic()), parallel)
                .collectList().block();
        return new Comparison(results);
    }

    Result compareOne(TransitRouteClient client, Place origin, Place destination, OffsetDateTime departure) {
        var lookup = client.find(origin, destination);
        var routes = lookup.routes().stream().sorted(Route.FASTEST).toList();
        var status = lookup.status() == Status.OK && routes.isEmpty() ? Status.NO_ROUTE : lookup.status();
        String time = departure == null ? null : departure.format(DateTimeFormatter.ISO_OFFSET_DATE_TIME);
        String operation = departure == null ? null : switch (status) {
            case OK -> "OPERATING";
            case NOT_OPERATING -> "NOT_OPERATING";
            default -> "UNKNOWN";
        };
        String basis = departure == null ? null : "SERVICE_CHECKED";
        if (status == Status.OK) {
            var route = routes.get(0);
            return new Result(destination.id(), status, client.provider(), route.durationSeconds(),
                    route.transferCount(), route.walkSeconds(), route.legs(), routes.subList(1, routes.size()),
                    time, basis, operation);
        }
        return new Result(destination.id(), status, client.provider(), null, null, null, List.of(), List.of(),
                time, basis, operation);
    }
}
