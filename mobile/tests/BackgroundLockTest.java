package cn.anxin.local;

public class BackgroundLockTest {
    private static void check(boolean ok) {
        if (!ok) throw new AssertionError();
    }
    public static void main(String[] args) {
        BackgroundLock lock = new BackgroundLock();
        check(!lock.resume(0));
        check(!lock.expired(900_000));
        lock.leave(900_000);
        check(!lock.resume(1_199_999));
        check(!lock.expired(1_500_000));
        lock.leave(1_500_000);
        lock.leave(1_600_000);
        check(lock.expired(1_800_000));
        check(lock.resume(1_800_000));
        check(!lock.resume(1_800_001));
        lock.leave(1_900_000);
        check(lock.resume(2_800_000));
        lock.leave(3_000_000);
        check(lock.resume(0));
        System.out.println("PASS: foreground has no idle timeout, background expiry at 300s, sleep and repeated transitions");
    }
}
