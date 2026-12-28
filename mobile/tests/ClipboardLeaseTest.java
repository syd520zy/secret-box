package cn.anxin.local;

public final class ClipboardLeaseTest {
    public static void main(String[] args) {
        ClipboardLease lease = new ClipboardLease("fixture", 11, 100);
        if (lease.remaining(30099) != 1 || lease.remaining(30100) != 0 ||
            !lease.owns("fixture", 11) || lease.owns("new-copy", 11) ||
            lease.owns("fixture", 12) || lease.owns(null, 11))
            throw new AssertionError("Clipboard ownership or expiry failed");
        System.out.println("PASS: clipboard expiry and replaced clip protection");
    }
}
