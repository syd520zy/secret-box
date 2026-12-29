package cn.anxin.local;

// All timestamps are elapsedRealtime milliseconds, including device sleep.
final class BackgroundLock {
    static final long LIMIT = 300_000L;
    private long since = -1;
    void leave(long now) {
        if (since < 0) since = now;
    }
    boolean expired(long now) {
        return since >= 0 && (now < since || now - since >= LIMIT);
    }
    boolean resume(long now) {
        boolean result = expired(now);
        since = -1;
        return result;
    }
}
