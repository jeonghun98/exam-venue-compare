package kr.onesearch;

import java.time.Duration;
import java.util.concurrent.TimeUnit;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Condition;
import org.springframework.context.annotation.ConditionContext;
import org.springframework.context.annotation.Conditional;
import org.springframework.core.type.AnnotatedTypeMetadata;
import org.springframework.stereotype.Component;

final class LocalExperiment implements Condition {
    @Override
    public boolean matches(ConditionContext context, AnnotatedTypeMetadata metadata) {
        var env = context.getEnvironment();
        return "true".equalsIgnoreCase(env.getProperty("onesearch.experiment.enabled"))
                && "127.0.0.1".equals(env.getProperty("server.address"))
                && !env.matchesProfiles("prod", "production");
    }
}

/** Counters belong to one explicitly started local experiment server, never to normal traffic. */
@Component
@Conditional(LocalExperiment.class)
final class ExperimentMeter {
    final int budget;
    final int perMinute;
    private final long intervalNanos;
    private long lastStart;
    int externalStarts;
    int localRejections;
    int upstreamLimits;
    int authFailures;
    String stopped;
    private volatile Thread owner;

    ExperimentMeter(@Value("${onesearch.experiment.budget}") int budget,
                    @Value("${onesearch.experiment.per-minute}") int perMinute) {
        if (budget < 1 || perMinute < 1) throw new IllegalArgumentException("Positive experiment limits required");
        this.budget = budget;
        this.perMinute = perMinute;
        this.intervalNanos = (Duration.ofMinutes(1).toNanos() + perMinute - 1) / perMinute;
    }

    void enter() { owner = Thread.currentThread(); }
    void leave() { owner = null; }
    // Only ordered experiment batches own a sending thread. Normal searches or
    // comparisons on this server must never borrow the experiment allowance.
    synchronized boolean acquire(KakaoBudget provider) {
        if (Thread.currentThread() != owner || stopped != null) return false;
        if (externalStarts >= budget) {
            localLimit();
            return false;
        }
        try {
            if (externalStarts > 0) TimeUnit.NANOSECONDS.sleep(intervalNanos - (System.nanoTime() - lastStart));
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            localLimit();
            return false;
        }
        if (!provider.acquire()) {
            localLimit();
            return false;
        }
        lastStart = System.nanoTime();
        externalStarts++;
        return true;
    }

    private void localLimit() {
        localRejections++;
        stopped = "LOCAL_LIMIT";
    }

    void received(Status status, boolean authFailure) {
        if (authFailure) {
            authFailures++;
            stopped = "AUTH_FAILURE";
        } else if (status == Status.RATE_LIMITED) {
            upstreamLimits++;
            stopped = "UPSTREAM_LIMIT";
        }
    }
}
