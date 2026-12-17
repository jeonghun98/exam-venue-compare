package kr.onesearch;

import java.util.List;
import java.util.Map;
import com.fasterxml.jackson.annotation.JsonInclude;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.web.bind.annotation.*;

@RestController
class ComparisonController {
    private final RouteComparisonService comparisons;

    ComparisonController(RouteComparisonService comparisons) {
        this.comparisons = comparisons;
    }

    record Result(String destinationId, Status status, String provider, Integer durationSeconds,
                  Integer transferCount, Integer walkSeconds, List<Leg> legs, List<Route> alternatives,
                  @JsonInclude(JsonInclude.Include.NON_NULL) String requestedDepartureAt,
                  @JsonInclude(JsonInclude.Include.NON_NULL) String timeBasis,
                  @JsonInclude(JsonInclude.Include.NON_NULL) String serviceStatus) {}
    record Comparison(List<Result> results) {}

    @PostMapping(value = "/api/route-comparisons", headers = "!X-OneSearch-Experiment")
    ResponseEntity<Comparison> compare(@RequestBody ComparisonRequest request) {
        request.validate();
        var comparison = comparisons.compare(request, request.departureInSeoul());
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(comparison);
    }

    @ExceptionHandler(IllegalArgumentException.class)
    @ResponseStatus(HttpStatus.BAD_REQUEST)
    Map<String, String> invalid(IllegalArgumentException error) {
        return Map.of("message", error.getMessage());
    }

    @ExceptionHandler(HttpMessageNotReadableException.class)
    @ResponseStatus(HttpStatus.BAD_REQUEST)
    Map<String, String> malformed() {
        return Map.of("message", "요청 형식을 확인해 주세요.");
    }
}
