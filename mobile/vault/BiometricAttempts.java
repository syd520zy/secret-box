package cn.anxin.local;

// One counter per system prompt. Android may end the prompt sooner.
final class BiometricAttempts {
    private int failures;
    boolean failed(){ return ++failures >= 3; }
}
