package cn.anxin.courier;

import java.time.*;

/** 0 = daily, 1..7 = ISO Monday..Sunday. Use the phone's current time zone. */
final class Timing {
    static final int DAY=7, HOUR=9, MINUTE=0;
    static long nextSunday(long now,ZoneId zone){return next(now,zone,DAY,HOUR,MINUTE);}
    static boolean shouldNotify(long due,long now,long confirmed){
        return due>0 && now>=due && now-due<24*60*60*1000L && confirmed<due;
    }
    static final long WINDOW = 30 * 60 * 1000L;
    static final int RESPONSE_TIMEOUT_MS=8*60*1000;
    static final int MAX_RETRIES=2;
    static boolean transientHttp(int code){
        return code==408||code==429||code==500||code==502||code==503||code==504;
    }
    // Keep the original due time across retries. Do not turn a weekly job into an all-day retry loop.
    static long retryAt(long due,long now,int retries){
        if(retries<0||retries>=MAX_RETRIES||!within(due,now))return 0;
        long next=now+(retries==0?120_000L:300_000L);
        return within(due,next)?next:0;
    }
    static long next(long now,ZoneId zone,int day,int hour,int minute){
        if(day<0||day>7)throw new IllegalArgumentException();
        ZonedDateTime local=Instant.ofEpochMilli(now).atZone(zone);
        for(int offset=0;offset<=7;offset++){
            LocalDate date=local.toLocalDate().plusDays(offset);
            if(day!=0&&date.getDayOfWeek().getValue()!=day)continue;
            long target=date.atTime(hour,minute).atZone(zone).toInstant().toEpochMilli();
            if(target>now)return target;
        }
        throw new IllegalStateException();
    }
    static boolean within(long planned,long actual){
        return actual>=planned&&actual-planned<WINDOW;
    }
}
