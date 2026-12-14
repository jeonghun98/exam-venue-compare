package kr.onesearch;

import static org.assertj.core.api.Assertions.assertThat;

import com.sun.net.httpserver.HttpServer;
import java.net.InetSocketAddress;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.jupiter.api.Test;
import org.springframework.web.reactive.function.client.WebClient;
import tools.jackson.databind.ObjectMapper;

class ProviderStudyTest {
    @Test
    void comparesSameCoordinatesWithSyntheticHttpAndIsolatesProviderFailures() throws Exception {
        var seen = new ArrayList<URI>();
        var kakaoBody = new AtomicReference<>("""
                {"status":"OK","routes":[{"properties":{"totalTime":541,"transfers":0}}]}
                """);
        var seoulBody = new AtomicReference<>("""
                <ServiceResult><msgHeader><headerCd>0</headerCd><itemCount>0</itemCount></msgHeader>
                <msgBody><itemList><time>28</time><pathList><fname>합성</fname><routeNm>노선</routeNm></pathList>
                </itemList></msgBody></ServiceResult>
                """);
        var stub = HttpServer.create(new InetSocketAddress("127.0.0.1",0),0);
        stub.createContext("/", exchange -> {
            try (exchange) {
                var uri = exchange.getRequestURI();
                seen.add(uri);
                var payload = uri.getPath().equals("/v2/routing/publictraffic") ? kakaoBody : seoulBody;
                var bytes = payload.get().getBytes(StandardCharsets.UTF_8);
                exchange.sendResponseHeaders(200, bytes.length);
                exchange.getResponseBody().write(bytes);
            }
        });
        stub.start();
        try {
            var base = "http://127.0.0.1:" + stub.getAddress().getPort();
            var json = new ObjectMapper();
            var timeout = Duration.ofSeconds(3);
            var config = new KakaoTransitConfiguration();
            WebClient web = config.kakaoWebClient(URI.create(base), "synthetic", timeout);
            var kakao = config.kakaoClient(web, json, new KakaoBudget(1, 10, System::nanoTime), java.util.Optional.empty(), timeout);
            var seoul = new SeoulStudyClient(URI.create(base+"/api/rest/pathinfo/getPathInfoByBusNSub"), "synthetic+", timeout);
            var from = new Place("a","A",126.9,37.48);
            var to = new Place("b","B",127.03,37.54);
            var report = ProviderStudy.compare(kakao,seoul,from,to);
            assertThat(report.kakao().routes().get(0).durationSeconds()).isEqualTo(541);
            var metric = report.seoul().routes().get(0);
            assertThat(metric).isEqualTo(new ProviderStudy.Metrics(null,"28",null,null,1,true,false,true));
            assertThat(seen.get(0).getQuery().split("&")).containsExactlyInAnyOrder(
                    "start_x=126.9","start_y=37.48","end_x=127.03","end_y=37.54");
            assertThat(seen.get(1).getRawQuery().split("&")).containsExactlyInAnyOrder(
                    "ServiceKey=synthetic%2B","startX=126.9","startY=37.48","endX=127.03","endY=37.54");
            seoulBody.set("<ServiceResult><msgHeader><headerCd>7</headerCd></msgHeader></ServiceResult>");
            var partial = ProviderStudy.compare(kakao,seoul,from,to);
            assertThat(partial.seoul().status()).isEqualTo(Status.NO_ROUTE);
            assertThat(partial.kakao().status()).isEqualTo(Status.OK);
            seoulBody.set("<!DOCTYPE root><ServiceResult/>");
            assertThat(ProviderStudy.compare(kakao,seoul,from,to).seoul().status()).isEqualTo(Status.UPSTREAM_ERROR);
            kakaoBody.set("bad-json");
            seoulBody.set("<ServiceResult><msgHeader><headerCd>0</headerCd></msgHeader><msgBody><itemList/><itemList><distance>210</distance></itemList></msgBody></ServiceResult>");
            var missing = ProviderStudy.compare(kakao,seoul,from,to);
            assertThat(missing.kakao().status()).isEqualTo(Status.UPSTREAM_ERROR);
            assertThat(missing.seoul().routes()).isEqualTo(List.of(new ProviderStudy.Metrics(null,null,null,null,null,false,false,false)));
            seoulBody.set("<ServiceResult><msgHeader><headerCd>0</headerCd></msgHeader><msgBody><itemList/></msgBody></ServiceResult>");
            assertThat(ProviderStudy.compare(kakao,seoul,from,to).seoul().status()).isEqualTo(Status.UPSTREAM_ERROR);
        } finally {
            stub.stop(0);
        }
    }
}
