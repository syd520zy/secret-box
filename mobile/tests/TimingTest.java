package cn.anxin.courier;

import java.time.*;

public final class TimingTest {
    static long at(String time,ZoneId zone){return LocalDateTime.parse(time).atZone(zone).toInstant().toEpochMilli();}
    static void verify(boolean ok){if(!ok)throw new AssertionError("Unexpected schedule");}
    public static void main(String[] args){
        ZoneId zone=ZoneId.of("Asia/Shanghai");
        long now=at("2026-12-28T09:15",zone);
        long sunday=at("2027-01-03T09:00",zone);
        verify(Timing.nextSunday(now,zone)==sunday);
        verify(Timing.nextSunday(sunday,zone)==at("2027-01-10T09:00",zone));
        verify(Timing.shouldNotify(sunday,sunday+90_000,now));
        verify(!Timing.shouldNotify(sunday,sunday-1,now));
        verify(!Timing.shouldNotify(sunday,sunday+60_000,sunday));
        verify(!Timing.shouldNotify(sunday,sunday+86_400_000,now));
        verify(Timing.next(now,zone,0,9,16)==now+60_000);
        verify(Timing.next(now,zone,0,9,15)==at("2026-12-29T09:15",zone));
        verify(Timing.next(now,zone,1,9,0)==at("2027-01-04T09:00",zone));
        verify(Timing.next(now,zone,7,8,30)==at("2027-01-03T08:30",zone));
        verify(!Timing.within(now,now-1));
        verify(Timing.within(now,now));
        verify(Timing.within(now,now+1_799_999));
        verify(!Timing.within(now,now+1_800_000));
        verify(Timing.RESPONSE_TIMEOUT_MS==480_000);
        verify(Timing.retryAt(now,now,0)==now+120_000);
        verify(Timing.retryAt(now,now+120_000,1)==now+420_000);
        verify(Timing.retryAt(now,now,2)==0);
        verify(Timing.retryAt(now,now+25*60_000L,1)==0);
        verify(Timing.retryAt(now,now-1,0)==0);
        for(int code:new int[]{408,429,500,502,503,504})verify(Timing.transientHttp(code));
        for(int code:new int[]{200,400,401,403,404,409,413})verify(!Timing.transientHttp(code));
        System.out.println("PASS: daily, weekly, year rollover, 30-minute start window, bounded retry and HTTP error handling");
    }
}
