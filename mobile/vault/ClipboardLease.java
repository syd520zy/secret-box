package cn.anxin.local;

final class ClipboardLease {
    private final String id;
    private final long stamp;
    private final long expires;

    ClipboardLease(String id, long stamp, long now) {
        this.id = id;
        this.stamp = stamp;
        this.expires = now + 30000L;
    }

    long remaining(long now) {
        return Math.max(0L, expires - now);
    }

    boolean owns(String marker, long timestamp) {
        return id.equals(marker) && stamp == timestamp;
    }
}
