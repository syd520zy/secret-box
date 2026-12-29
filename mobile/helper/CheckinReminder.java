package cn.anxin.courier;

import android.app.*;
import android.content.*;
import java.time.ZoneId;

/** Local reminders never send a check-in or retrieve a credential. */
public final class CheckinReminder extends BroadcastReceiver {
    static final String OPEN="anxin.open.checkin";
    private static final String CHANNEL="weekly-checkin", FIRE="anxin.remind.checkin";
    private static final int ID=91;
    static boolean enabled(Context c){return Upload.prefs(c).getBoolean("remind",false);}
    static boolean allowed(Context c){
        NotificationManager nm=c.getSystemService(NotificationManager.class);
        nm.createNotificationChannel(new NotificationChannel(CHANNEL,"本人签到",NotificationManager.IMPORTANCE_DEFAULT));
        return nm.areNotificationsEnabled()&&nm.getNotificationChannel(CHANNEL).getImportance()!=NotificationManager.IMPORTANCE_NONE;
    }
    static void clear(Context c){c.getSystemService(NotificationManager.class).cancel(ID);}
    static void set(Context c,boolean on){
        AlarmManager alarms=c.getSystemService(AlarmManager.class);
        PendingIntent event=PendingIntent.getBroadcast(c,ID,new Intent(c,CheckinReminder.class).setAction(FIRE),
            PendingIntent.FLAG_IMMUTABLE|PendingIntent.FLAG_UPDATE_CURRENT);
        long next=on?Timing.nextSunday(System.currentTimeMillis(),ZoneId.systemDefault()):0;
        if(on)alarms.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP,next,event);
        else{alarms.cancel(event);clear(c);}
        Upload.prefs(c).edit().putBoolean("remind",on).putLong("remindAt",next).apply();
    }
    @Override public void onReceive(Context c,Intent intent){
        if(!enabled(c))return;
        SharedPreferences cfg=Upload.prefs(c);
        long due=cfg.getLong("remindAt",0), now=System.currentTimeMillis();
        boolean clockChange=Intent.ACTION_TIME_CHANGED.equals(intent.getAction())||
            Intent.ACTION_TIMEZONE_CHANGED.equals(intent.getAction());
        boolean notify=!clockChange&&Timing.shouldNotify(due,now,cfg.getLong("confirmed",0));
        set(c,true);
        if(!notify||!allowed(c))return;
        PendingIntent open=PendingIntent.getActivity(c,ID,new Intent(c,Courier.class)
            .setAction(OPEN).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK|Intent.FLAG_ACTIVITY_EXCLUDE_FROM_RECENTS),
            PendingIntent.FLAG_IMMUTABLE|PendingIntent.FLAG_UPDATE_CURRENT);
        Notification note=new Notification.Builder(c,CHANNEL)
            .setSmallIcon(android.R.drawable.ic_dialog_info).setContentTitle("安心匣 · 每周签到")
            .setContentText("请打开备份助手，验证身份并签到。")
            .setVisibility(Notification.VISIBILITY_PRIVATE).setContentIntent(open)
            .setAutoCancel(true).build();
        try{c.getSystemService(NotificationManager.class).notify(ID,note);}
        catch(SecurityException ignored){/* Notifications were disabled after the check. */}
    }
}
