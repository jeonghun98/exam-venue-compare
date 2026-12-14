package kr.onesearch;

import java.net.URI;
import java.net.http.HttpClient;
import java.time.Duration;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.http.HttpHeaders;
import org.springframework.http.client.reactive.JdkClientHttpConnector;
import org.springframework.web.reactive.function.client.WebClient;
import tools.jackson.databind.ObjectMapper;

@Configuration(proxyBeanMethods = false)
@ConditionalOnProperty(name = "onesearch.transit.provider", havingValue = "kakao")
class KakaoTransitConfiguration {
    @Bean
    URI kakaoBaseUri() {
        return URI.create("https://dapi.kakao.com");
    }

    @Bean
    KakaoBudget kakaoBudget(@Value("${onesearch.kakao.max-concurrent:3}") int concurrent,
                            @Value("${onesearch.kakao.calls-per-minute:60}") int callsPerMinute) {
        return new KakaoBudget(concurrent, callsPerMinute, System::nanoTime);
    }

    @Bean
    WebClient kakaoWebClient(URI baseUri,
            @Value("${KAKAO_REST_API_KEY:}") String restKey,
            @Value("${onesearch.kakao.timeout:3s}") Duration timeout) {
        if (restKey.isBlank()) throw new IllegalStateException("KAKAO_REST_API_KEY is required in kakao mode");
        if (timeout.isZero() || timeout.isNegative()) throw new IllegalArgumentException("Kakao timeout must be positive");
        var transport = HttpClient.newBuilder().connectTimeout(timeout)
                .followRedirects(HttpClient.Redirect.NEVER).build();
        return WebClient.builder().baseUrl(baseUri.toString())
                .clientConnector(new JdkClientHttpConnector(transport))
                .defaultHeader(HttpHeaders.AUTHORIZATION, "KakaoAK " + restKey)
                .codecs(codecs -> codecs.defaultCodecs().maxInMemorySize(8 * 1024 * 1024))
                .build();
    }

    @Bean
    KakaoTransitRouteClient kakaoClient(WebClient web, ObjectMapper json, KakaoBudget budget, java.util.Optional<ExperimentMeter> experiment,
            @Value("${onesearch.kakao.timeout:3s}") Duration timeout) {
        return new KakaoTransitRouteClient(web, json, timeout, budget, experiment.orElse(null));
    }
}
