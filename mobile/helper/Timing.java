package cn.anxin.courier;

import java.time.*;

/** 0 = daily, 1..7 = ISO Monday..Sunday. Use the phone's current time zone. */
final class Timing {
    static final long WINDOW = 30 * 60 * 1000L;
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
