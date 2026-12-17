package kr.onesearch;

import java.util.ArrayList;
import org.springframework.context.annotation.Conditional;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;
import org.springframework.http.HttpStatus;

@RestController
@Conditional(LocalExperiment.class)
final class ChamberExperimentController {
    private final ExperimentMeter meter;
    private final RouteComparisonService comparisons;
    private final TransitRouteClient client;

    ChamberExperimentController(ExperimentMeter meter, RouteComparisonService comparisons, TransitRouteClient client) {
        this.meter = meter;
        this.comparisons = comparisons;
        this.client = client;
    }

    record Setup(String provider, int budget, int perMinute, int externalStarts, String stopped) {}

    @GetMapping("/api/chamber-experiment")
    synchronized ResponseEntity<Setup> setup() {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(new Setup(
                client.provider(), meter.budget, meter.perMinute, meter.externalStarts, meter.stopped));
    }

    // Serialize batches so a terminal response stops the next send, even when
    // several CLI requests arrive at once. Counter deltas belong to one batch.
    @PostMapping(value = "/api/route-comparisons", headers = "X-OneSearch-Experiment=1")
    synchronized ResponseEntity<ComparisonController.Comparison> measure(@RequestBody ComparisonRequest request) {
        try {
            request.validate();
            if (request.departureAt() != null)
                throw new IllegalArgumentException("후보 수 실험은 출발 시각 지정을 지원하지 않습니다.");
        } catch (IllegalArgumentException e) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, e.getMessage());
        }
        int starts = meter.externalStarts;
        int local = meter.localRejections;
        int upstream = meter.upstreamLimits;
        int auth = meter.authFailures;
        var results = new ArrayList<ComparisonController.Result>();
        meter.enter();
        try {
            for (Place destination : request.destinations()) {
                if (meter.stopped != null) break;
                results.add(comparisons.compareOne(client, request.origin(), destination, null));
            }
        } finally {
            meter.leave();
        }
        return ResponseEntity.ok().cacheControl(CacheControl.noStore())
                .header("X-Experiment-External-Starts", Integer.toString(meter.externalStarts - starts))
                .header("X-Experiment-Local-Rejections", Integer.toString(meter.localRejections - local))
                .header("X-Experiment-Upstream-Limits", Integer.toString(meter.upstreamLimits - upstream))
                .header("X-Experiment-Auth-Failures", Integer.toString(meter.authFailures - auth))
                .header("X-Experiment-Skipped", Integer.toString(request.destinations().size() - results.size()))
                .body(new ComparisonController.Comparison(results));
    }
}
