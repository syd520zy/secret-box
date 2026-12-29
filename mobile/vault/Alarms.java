package cn.anxin.local;

import android.app.*;
import android.content.*;
import org.json.JSONArray;

public final class Alarms extends BroadcastReceiver {
    private static final String ACTION="cn.anxin.local.DUE";
    static boolean enabled(Context ctx) {
        return ctx.getSharedPreferences("alarms",0).getBoolean("enabled",true);
    }
    static boolean channelBlocked(Context ctx) {
        NotificationChannel channel=ctx.getSystemService(NotificationManager.class).getNotificationChannel("tasks");
        return channel!=null && channel.getImportance()==NotificationManager.IMPORTANCE_NONE;
    }
    static boolean permitted(Context ctx) {
        return ctx.getSystemService(NotificationManager.class).areNotificationsEnabled() && !channelBlocked(ctx);
    }
    static void setEnabled(Context ctx,boolean enabled) {
        ctx.getSharedPreferences("alarms",0).edit().putBoolean("enabled",enabled).apply();
        schedule(ctx,null);
        if(!enabled)ctx.getSystemService(NotificationManager.class).cancel(3);
    }
    // All entry points, including reboot and data saves, must respect the device switch.
    static synchronized void schedule(Context ctx, String times) {
        SharedPreferences prefs=ctx.getSharedPreferences("alarms",0);
        if(times!=null)prefs.edit().putString("dates",times).apply();
        AlarmManager manager=ctx.getSystemService(AlarmManager.class);
        PendingIntent call=PendingIntent.getBroadcast(ctx,1,new Intent(ctx,Alarms.class).setAction(ACTION),PendingIntent.FLAG_IMMUTABLE);
        try {
            manager.cancel(call);
            if(!enabled(ctx) || !permitted(ctx))return;
            JSONArray dates=new JSONArray(prefs.getString("dates","[]"));
            long next=Long.MAX_VALUE,now=System.currentTimeMillis();
            for(int i=0;i<dates.length();i++) {
                long t=dates.getLong(i);
                if(t>now)next=Math.min(t,next);
            }
            if(next!=Long.MAX_VALUE)manager.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP,next,call);
        } catch(Exception ignored){}
    }
    @Override public void onReceive(Context ctx,Intent in){
        if(ACTION.equals(in.getAction()) && enabled(ctx) && permitted(ctx)){
            NotificationManager nm=ctx.getSystemService(NotificationManager.class);
            nm.createNotificationChannel(new NotificationChannel("tasks","本地提醒",NotificationManager.IMPORTANCE_DEFAULT));
            if(nm.areNotificationsEnabled()){
                PendingIntent open=PendingIntent.getActivity(ctx,0,new Intent(ctx,Vault.class),PendingIntent.FLAG_IMMUTABLE);
                nm.notify(3,new Notification.Builder(ctx,"tasks").setSmallIcon(android.R.drawable.ic_dialog_info)
                    .setContentTitle("安心匣有待办事项").setContentText("解锁查看详情").setAutoCancel(true).setContentIntent(open).build());
            }
        }
        schedule(ctx,null);
    }
}
