package cn.anxin.courier;

import android.app.job.*;
import android.content.*;
import android.security.keystore.*;
import android.util.Base64;
import android.util.AtomicFile;
import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.security.*;
import java.util.*;
import javax.crypto.*;
import javax.crypto.spec.GCMParameterSpec;
import javax.net.ssl.HttpsURLConnection;

public final class Upload extends JobService {
    static final int LIMIT=64*1024*1024;
    static SharedPreferences prefs(Context c){return c.getSharedPreferences("settings",MODE_PRIVATE);}
    static String base(Context c){return prefs(c).getString("base","");}
    private static final String ALIAS="upload";
    private static SecretKey key(boolean create)throws Exception {
        KeyStore store=KeyStore.getInstance("AndroidKeyStore");
        store.load(null);
        if(create&&!store.containsAlias(ALIAS)){
            KeyGenerator gen=KeyGenerator.getInstance("AES","AndroidKeyStore");
            gen.init(new KeyGenParameterSpec.Builder(ALIAS,KeyProperties.PURPOSE_ENCRYPT|KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes("GCM").setEncryptionPaddings("NoPadding").build());
            return gen.generateKey();
        }
        return (SecretKey)store.getKey(ALIAS,null);
    }
    static void configure(Context c,String dest,String token)throws Exception{
        URL url=new URL(dest);
        if(!"https".equals(url.getProtocol())||url.getHost().isEmpty()||url.getUserInfo()!=null||
            url.getQuery()!=null||url.getRef()!=null||token.length()<32)throw new IOException();
        if(!base(c).isEmpty()&&!dest.equals(base(c))&&(queue(c).length>0||prefs(c).getBoolean("weekly",false)))throw new IOException();
        Cipher cipher=Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.ENCRYPT_MODE,key(true));
        cipher.updateAAD(dest.getBytes(StandardCharsets.UTF_8));
        byte[] enc=cipher.doFinal(token.getBytes(StandardCharsets.UTF_8));
        prefs(c).edit().putString("base",dest).putString("token",Base64.encodeToString(enc,Base64.NO_WRAP))
            .putString("iv",Base64.encodeToString(cipher.getIV(),Base64.NO_WRAP)).commit();
    }
    private static String credential(Context c,String dest)throws Exception{
        Cipher cipher=Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.DECRYPT_MODE,key(false),new GCMParameterSpec(128,Base64.decode(prefs(c).getString("iv",""),0)));
        cipher.updateAAD(dest.getBytes(StandardCharsets.UTF_8));
        return new String(cipher.doFinal(Base64.decode(prefs(c).getString("token",""),0)),StandardCharsets.UTF_8);
    }
    static File[] queue(Context c){
        File[] files=c.getFilesDir().listFiles((dir,name)->name.endsWith(".axb"));
        if(files==null)return new File[0];
        Arrays.sort(files,Comparator.comparingLong(File::lastModified));
        return files;
    }
    static String hash(byte[] bytes)throws Exception{
        StringBuilder out=new StringBuilder();
        for(byte b:MessageDigest.getInstance("SHA-256").digest(bytes))out.append(String.format(Locale.ROOT,"%02x",b&255));
        return out.toString();
    }
    static void enqueue(Context c,InputStream input)throws Exception{
        if(queue(c).length>=8)throw new IOException();
        ByteArrayOutputStream stream=new ByteArrayOutputStream();
        byte[] buf=new byte[65536];
        for(int n;(n=input.read(buf))!=-1;){
            if(stream.size()+n>LIMIT)throw new IOException();
            stream.write(buf,0,n);
        }
        byte[] bytes=stream.toByteArray();
        String prefix=new String(bytes,0,Math.min(96,bytes.length),StandardCharsets.ISO_8859_1);
        if(!prefix.startsWith("ANX-LOCAL-1\npersonal\nPK\003\004"))throw new IOException();
        AtomicFile target=new AtomicFile(new File(c.getFilesDir(),hash(bytes)+".axb"));
        FileOutputStream out=target.startWrite();
        try{out.write(bytes);target.finishWrite(out);}catch(Exception e){target.failWrite(out);throw e;}
        JobScheduler scheduler=c.getSystemService(JobScheduler.class);
        JobInfo job=new JobInfo.Builder(11,new ComponentName(c,Upload.class))
            .setRequiredNetworkType(JobInfo.NETWORK_TYPE_UNMETERED)
            .setPersisted(true).setBackoffCriteria(60000,JobInfo.BACKOFF_POLICY_EXPONENTIAL).build();
        if(scheduler.schedule(job)!=JobScheduler.RESULT_SUCCESS)throw new IOException();
    }
    static void send(Context c,File file,String checkin)throws Exception{
        boolean personal=file==null;
        String dest=base(c);
        String token=personal?checkin:credential(c,dest);
        HttpsURLConnection conn=(HttpsURLConnection)new URL(dest+(personal?"/checkin":"/package")).openConnection();
        conn.setInstanceFollowRedirects(false);
        conn.setConnectTimeout(12000);conn.setReadTimeout(60000);
        conn.setRequestMethod(personal?"POST":"PUT");
        conn.setRequestProperty("Authorization","Bearer "+token);
        conn.setRequestProperty("Connection","close");
        conn.setDoOutput(true);
        String expected=personal?"confirmed":file.getName().substring(0,64);
        if(!personal)conn.setRequestProperty("X-SHA256",expected);
        conn.setFixedLengthStreamingMode(personal?0:file.length());
        try{
            if(!personal&&Thread.currentThread().isInterrupted())throw new IOException();
            try(OutputStream out=conn.getOutputStream()){
                if(!personal)try(InputStream in=new FileInputStream(file)){
                    byte[] b=new byte[65536];
                    for(int n;(n=in.read(b))!=-1;){
                        if(Thread.currentThread().isInterrupted())throw new IOException();
                        out.write(b,0,n);
                    }
                }
            }
            if(conn.getResponseCode()!=200)throw new IOException();
            try(InputStream in=conn.getInputStream()){
                for(byte b:expected.getBytes(StandardCharsets.US_ASCII))if(in.read()!=b)throw new IOException();
                if(in.read()!=-1)throw new IOException();
            }
        }finally{conn.disconnect();}
        prefs(c).edit().putLong(personal?"confirmed":"uploaded",System.currentTimeMillis()).apply();
    }
    static void plan(Context c,int day,int hour,int minute){
        long now=System.currentTimeMillis();
        long due=Timing.next(now,java.time.ZoneId.systemDefault(),day,hour,minute);
        int jobId=prefs(c).getInt("scheduledJob",13)==12?13:12;
        JobScheduler manager=c.getSystemService(JobScheduler.class);
        JobInfo job=new JobInfo.Builder(jobId,new ComponentName(c,Upload.class))
            .setRequiredNetworkType(JobInfo.NETWORK_TYPE_UNMETERED).setPersisted(true)
            .setMinimumLatency(due-now).build();
        if(manager.schedule(job)!=JobScheduler.RESULT_SUCCESS)throw new IllegalStateException();
        prefs(c).edit().putBoolean("weekly",true).putLong("due",due).putInt("day",day)
            .putInt("hour",hour).putInt("minute",minute).putInt("scheduledJob",jobId).apply();
    }
    static void configurePlan(Context c,int day,int hour,int minute){
        int previous=prefs(c).getInt("scheduledJob",0);
        plan(c,day,hour,minute);
        if(previous!=0)c.getSystemService(JobScheduler.class).cancel(previous);
    }
    static void stopPlan(Context c){
        JobScheduler manager=c.getSystemService(JobScheduler.class);
        prefs(c).edit().putBoolean("weekly",false).remove("due").apply();
        manager.cancel(12);manager.cancel(13);
    }
    private void weekly()throws Exception{
        File staged=null;
        try(InputStream in=getContentResolver().openInputStream(android.net.Uri.parse("content://cn.anxin.local.snapshot/weekly"))){
            File tmp=File.createTempFile("weekly",".tmp",getCacheDir());
            staged=tmp;
            MessageDigest digest=MessageDigest.getInstance("SHA-256");
            try(FileOutputStream out=new FileOutputStream(tmp)){
                int size=0;
                byte[] bytes=new byte[65536];
                for(int count;(count=in.read(bytes))!=-1;){
                    size+=count;
                    if(size>LIMIT)throw new IOException();
                    digest.update(bytes,0,count);out.write(bytes,0,count);
                }
            }
            StringBuilder name=new StringBuilder();
            for(byte b:digest.digest())name.append(String.format(Locale.ROOT,"%02x",b&255));
            File copy=new File(getCacheDir(),name+".axb");
            if(!tmp.renameTo(copy))throw new IOException();
            staged=copy;
            if(!prefs(this).getBoolean("weekly",false)||!jobs.containsValue(Thread.currentThread()))throw new IOException();
            send(this,copy,null);
        }finally{if(staged!=null)staged.delete();}
    }
    private final java.util.concurrent.ConcurrentMap<Integer,Thread> jobs=new java.util.concurrent.ConcurrentHashMap<>();
    @Override public boolean onStartJob(JobParameters p){
        Thread running=new Thread(()->{
            boolean retry=false;
            if(p.getJobId()!=11){
                SharedPreferences config=prefs(this);
                int job=p.getJobId();
                if(config.getBoolean("weekly",false)&&config.getInt("scheduledJob",0)==job){
                    boolean ok=false;
                    if(Timing.within(config.getLong("due",0),System.currentTimeMillis())){
                        try{weekly();ok=true;}catch(Exception ignored){}
                    }
                    config.edit().putBoolean("failed",!ok).apply();
                    Thread worker=Thread.currentThread();
                    new android.os.Handler(getMainLooper()).post(()->{
                        if(!jobs.remove(job,worker))return;
                        if(config.getBoolean("weekly",false)&&config.getInt("scheduledJob",0)==job){
                            try{plan(this,config.getInt("day",0),config.getInt("hour",9),config.getInt("minute",0));}
                            catch(Exception e){stopPlan(this);config.edit().putBoolean("failed",true).apply();}
                        }
                        jobFinished(p,false);
                    });
                    return;
                }
            }else for(File f:queue(this)){
                if(Thread.currentThread()!=jobs.get(p.getJobId()))return;
                try{send(this,f,null);if(!f.delete())retry=true;}
                catch(Exception e){retry=true;}
            }
            if(jobs.remove(p.getJobId(),Thread.currentThread()))jobFinished(p,retry);
        });
        jobs.put(p.getJobId(),running);running.start();return true;
    }
    @Override public boolean onStopJob(JobParameters p){Thread t=jobs.remove(p.getJobId());if(t!=null)t.interrupt();return true;}
}
