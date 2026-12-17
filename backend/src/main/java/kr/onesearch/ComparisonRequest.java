package kr.onesearch;

import java.time.DateTimeException;
import java.time.OffsetDateTime;
import java.time.ZoneId;
import java.util.HashSet;
import java.util.List;
import java.util.stream.Stream;

record Place(String id, String name, Double lng, Double lat) {
    Place {
        id = id == null ? null : id.strip();
        name = name == null ? null : name.strip();
    }
}

record ComparisonRequest(Place origin, List<Place> destinations, String departureAt) {
    static final ZoneId SEOUL = ZoneId.of("Asia/Seoul");

    ComparisonRequest(Place origin, List<Place> destinations) {
        this(origin, destinations, null);
    }

    OffsetDateTime departureInSeoul() {
        if (departureAt == null) return null;
        try {
            var departure = OffsetDateTime.parse(departureAt).atZoneSameInstant(SEOUL).toOffsetDateTime();
            if (departure.getYear() > 9999 || departure.getSecond() != 0 || departure.getNano() != 0)
                throw new IllegalArgumentException("출발 시각은 9999년까지 분 단위로 지정해 주세요.");
            if (!departure.isAfter(OffsetDateTime.now(SEOUL)))
                throw new IllegalArgumentException("현재보다 늦은 출발 시각을 선택해 주세요.");
            return departure;
        } catch (DateTimeException error) {
            throw new IllegalArgumentException("시험일과 출발 시각, 시간대를 확인해 주세요.");
        }
    }

    private record Point(double lng, double lat) {}

    void validate() {
        if (destinations == null || destinations.size() < 2 || destinations.size() > 5) {
            throw new IllegalArgumentException("후보 목적지는 2~5곳을 선택해 주세요.");
        }
        var ids = new HashSet<String>();
        var points = new HashSet<Point>();
        for (var place : Stream.concat(Stream.of(origin), destinations.stream()).toList()) {
            if (place == null || place.id() == null || place.id().isEmpty()
                    || place.name() == null || place.name().isEmpty()) {
                throw new IllegalArgumentException("출발지와 각 목적지의 ID, 이름을 입력해 주세요.");
            }
            if (!inRange(place.lng(), 180) || !inRange(place.lat(), 90)) {
                throw new IllegalArgumentException("장소의 경도와 위도 범위를 확인해 주세요.");
            }
            // Normalize signed zero so equivalent coordinates have the same identity.
            var point = new Point(place.lng() + 0.0, place.lat() + 0.0);
            if (!ids.add(place.id()) || !points.add(point)) {
                throw new IllegalArgumentException("출발지와 목적지는 서로 다른 장소여야 합니다.");
            }
        }
    }

    private static boolean inRange(Double value, int limit) {
        return value != null && Double.isFinite(value) && Math.abs(value) <= limit;
    }
}
