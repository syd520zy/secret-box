package cn.anxin.courier;

import java.time.*;

public final class TimingTest {
    static long at(String time,ZoneId zone){return LocalDateTime.parse(time).atZone(zone).toInstant().toEpochMilli();}
    static void verify(boolean ok){if(!ok)throw new AssertionError("Unexpected schedule");}
    public static void main(String[] args){
        ZoneId zone=ZoneId.of("Asia/Shanghai");
        long now=at("2026-12-28T09:15",zone);
        verify(Timing.next(now,zone,0,9,16)==now+60_000);
        verify(Timing.next(now,zone,0,9,15)==at("2026-12-29T09:15",zone));
        verify(Timing.next(now,zone,1,9,0)==at("2027-01-04T09:00",zone));
        verify(Timing.next(now,zone,7,8,30)==at("2027-01-03T08:30",zone));
        verify(!Timing.within(now,now-1));
        verify(Timing.within(now,now));
        verify(Timing.within(now,now+1_799_999));
        verify(!Timing.within(now,now+1_800_000));
        System.out.println("PASS: daily, weekly, year rollover, 30-minute start window");
    }
}
