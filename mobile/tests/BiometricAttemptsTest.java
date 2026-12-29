package cn.anxin.local;

public final class BiometricAttemptsTest {
    public static void main(String[] args) {
        BiometricAttempts a = new BiometricAttempts();
        if (a.failed() || a.failed() || !a.failed() || !a.failed()) throw new AssertionError();
        if (new BiometricAttempts().failed()) throw new AssertionError();
        System.out.println("PASS: password fallback after three failed matches, new prompt starts fresh");
    }
}
