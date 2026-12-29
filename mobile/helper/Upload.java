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
    static String base(Context c){
        String saved=prefs(c).getString("base","");
        return pinned()&&!saved.equals(RecoveryClient.DEFAULT_BASE)?"":saved;
    }
    static boolean pinned(){return !RecoveryClient.DEFAULT_BASE.isEmpty();}
    static String destination(Context c){return pinned()?RecoveryClient.DEFAULT_BASE:base(c);}
    static android.widget.EditText serverField(PluginScreen page,String url){
        if(pinned()){page.label(url);return null;}
        android.widget.EditText input=page.field("HTTPS 备份服务地址",false);
        input.setInputType(android.text.InputType.TYPE_CLASS_TEXT|android.text.InputType.TYPE_TEXT_VARIATION_URI);
        input.setText(url);input.setHint("https://example.com");
        return input;
    }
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
    static void configure(Context c,String dest,String token,String checkin,String manage)throws Exception{
        if(pinned()&&!dest.equals(destination(c)))throw new IOException();
        String previous=prefs(c).getString("base","");
        new RecoveryClient(dest);
        URL url=new URL(dest);
        if(!"https".equals(url.getProtocol())||url.getHost().isEmpty()||url.getUserInfo()!=null||
            url.getQuery()!=null||url.getRef()!=null||token.length()<32)throw new IOException();
        if(!previous.isEmpty()&&!dest.equals(previous)&&(queue(c).length>0||prefs(c).getBoolean("weekly",false)))throw new IOException();
        Cipher cipher=Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.ENCRYPT_MODE,key(true));
        cipher.updateAAD(dest.getBytes(StandardCharsets.UTF_8));
        byte[] enc=cipher.doFinal(token.getBytes(StandardCharsets.UTF_8));
        SharedPreferences.Editor edit=prefs(c).edit();
        if(!dest.equals(previous))edit.remove("confirmed").remove("uploaded").remove("owner.checkin").remove("owner.manage");
        if(!checkin.isEmpty()||!manage.isEmpty()){
            if(token.equals(checkin)||token.equals(manage))throw new IOException();
            OwnerAccess.pair(edit,dest,checkin,manage);
        }
        if(!edit.putString("base",dest).putString("token",Base64.encodeToString(enc,Base64.NO_WRAP))
            .putString("iv",Base64.encodeToString(cipher.getIV(),Base64.NO_WRAP)).commit())throw new IOException();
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
        scheduleManual(c);
    }
    static boolean allowMobile(Context c){return prefs(c).getBoolean("allowMobile",true);}
    private static JobInfo.Builder uploadJob(Context c,int id){
        int network=allowMobile(c)?JobInfo.NETWORK_TYPE_ANY:JobInfo.NETWORK_TYPE_UNMETERED;
        return new JobInfo.Builder(id,new ComponentName(c,Upload.class))
            .setRequiredNetworkType(network).setPersisted(true)
            .setBackoffCriteria(120_000L,JobInfo.BACKOFF_POLICY_EXPONENTIAL);
    }
    static synchronized void scheduleManual(Context c){
        if(queue(c).length==0)return;
        JobInfo job=uploadJob(c,11).build();
        if(c.getSystemService(JobScheduler.class).schedule(job)!=JobScheduler.RESULT_SUCCESS)
            throw new IllegalStateException();
        prefs(c).edit().remove("manualRetries").remove("manualError").apply();
    }
    private static void refreshJobs(Context c){
        SharedPreferences cfg=prefs(c);
        if(cfg.getBoolean("weekly",false)){
            int id=cfg.getInt("scheduledJob",12);
            scheduleAt(c,id,cfg.getLong("nextAttempt",cfg.getLong("due",0)));
        }
        scheduleManual(c);
    }
    static synchronized void changeNetwork(Context c,boolean allow){
        boolean previous=allowMobile(c);
        if(allow==previous)return;
        prefs(c).edit().putBoolean("allowMobile",allow).apply();
        try{refreshJobs(c);}
        catch(RuntimeException e){
            prefs(c).edit().putBoolean("allowMobile",previous).apply();
            refreshJobs(c);
            throw e;
        }
    }
    private static final class TransferFailure extends IOException {
        final boolean retry;
        TransferFailure(String message,boolean retry){super(message);this.retry=retry;}
    }
    static void send(Context c,File file,String checkin)throws Exception{
        boolean personal=file==null;
        try{transfer(c,file,checkin);}
        catch(TransferFailure failure){throw failure;}
        catch(javax.net.ssl.SSLHandshakeException|javax.net.ssl.SSLPeerUnverifiedException e){
            throw new TransferFailure("服务证书验证失败，请核对地址",false);
        }catch(IOException e){
            throw new TransferFailure(e instanceof SocketTimeoutException?"等待服务器超时":"网络连接中断",true);
        }
        prefs(c).edit().putLong(personal?"confirmed":"uploaded",System.currentTimeMillis()).apply();
    }
    private static void transfer(Context c,File file,String checkin)throws Exception{
        boolean personal=file==null;
        String dest=base(c);
        if(dest.isEmpty())throw new TransferFailure("请核对服务地址并重新配对",false);
        String token=personal?checkin:credential(c,dest);
        HttpsURLConnection conn=(HttpsURLConnection)new URL(dest+(personal?"/checkin":"/package")).openConnection();
        conn.setInstanceFollowRedirects(false);
        conn.setConnectTimeout(personal?12000:20000);conn.setReadTimeout(personal?60000:Timing.RESPONSE_TIMEOUT_MS);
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
            int status=conn.getResponseCode();
            if(status!=200){
                String message=status==401||status==403?"上传令牌无效，请更新连接设置":
                    status==429?"服务器繁忙":status==413?"备份超过服务器大小限制":"服务器返回 "+status;
                throw new TransferFailure(message,Timing.transientHttp(status));
            }
            try(InputStream in=conn.getInputStream()){
                for(byte b:expected.getBytes(StandardCharsets.US_ASCII))if(in.read()!=b)throw new TransferFailure("服务器回执与备份不匹配",false);
                if(in.read()!=-1)throw new TransferFailure("服务器回执无效",false);
            }
        }finally{conn.disconnect();}
    }
    private static void scheduleAt(Context c,int jobId,long due){
        JobInfo job=uploadJob(c,jobId).setMinimumLatency(Math.max(0,due-System.currentTimeMillis())).build();
        if(c.getSystemService(JobScheduler.class).schedule(job)!=JobScheduler.RESULT_SUCCESS)
            throw new IllegalStateException();
    }
    static void plan(Context c,int day,int hour,int minute){
        long due=Timing.next(System.currentTimeMillis(),java.time.ZoneId.systemDefault(),day,hour,minute);
        int jobId=prefs(c).getInt("scheduledJob",13)==12?13:12;
        scheduleAt(c,jobId,due);
        prefs(c).edit().putBoolean("weekly",true).putLong("due",due).putInt("day",day)
            .putInt("hour",hour).putInt("minute",minute).putInt("scheduledJob",jobId)
            .remove("nextAttempt").remove("retries").apply();
    }
    static void configurePlan(Context c,int day,int hour,int minute){
        int previous=prefs(c).getInt("scheduledJob",0);
        plan(c,day,hour,minute);
        if(previous!=0)c.getSystemService(JobScheduler.class).cancel(previous);
    }
    static void stopPlan(Context c){
        JobScheduler manager=c.getSystemService(JobScheduler.class);
        prefs(c).edit().putBoolean("weekly",false).remove("due").remove("nextAttempt").remove("retries").remove("failed").remove("failureReason").apply();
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
    private void finishScheduled(int job,TransferFailure error){
        SharedPreferences config=prefs(this);
        if(!config.getBoolean("weekly",false)||config.getInt("scheduledJob",0)!=job)return;
        int retries=config.getInt("retries",0);
        long retry=error!=null&&error.retry?Timing.retryAt(config.getLong("due",0),System.currentTimeMillis(),retries):0;
        config.edit().putBoolean("failed",error!=null)
            .putString("failureReason",error==null?null:error.getMessage()).apply();
        try{
            if(retry!=0){
                int next=job==12?13:12;
                scheduleAt(this,next,retry);
                config.edit().putInt("scheduledJob",next).putLong("nextAttempt",retry).putInt("retries",retries+1).apply();
            }else{
                plan(this,config.getInt("day",Timing.DAY),config.getInt("hour",Timing.HOUR),config.getInt("minute",Timing.MINUTE));
            }
        }catch(RuntimeException e){
            stopPlan(this);
            config.edit().putBoolean("failed",true).putString("failureReason","请重新保存同步计划").apply();
        }
    }
    private TransferFailure runScheduled(){
        if(!Timing.within(prefs(this).getLong("due",0),System.currentTimeMillis()))
            return new TransferFailure("已错过本次 30 分钟上传时段",false);
        try{weekly();return null;}
        catch(TransferFailure e){return e;}
        catch(FileNotFoundException|SecurityException e){return new TransferFailure("请在安心匣授权读取加密快照",false);}
        catch(Exception e){return new TransferFailure("请检查快照和连接设置",false);}
    }
    private TransferFailure runManual(){
        for(File file:queue(this)){
            if(Thread.currentThread().isInterrupted())break;
            try{
                send(this,file,null);
                if(!file.delete())return new TransferFailure("清理上传队列失败",false);
            }catch(TransferFailure e){return e;}
            catch(Exception e){return new TransferFailure("请检查备份文件和连接设置",false);}
        }
        return null;
    }
    @Override public boolean onStartJob(JobParameters p){
        int job=p.getJobId();
        SharedPreferences cfg=prefs(this);
        if(job!=11&&(!cfg.getBoolean("weekly",false)||cfg.getInt("scheduledJob",0)!=job))return false;
        Thread running=new Thread(()->{
            TransferFailure error=job==11?runManual():runScheduled();
            Thread worker=Thread.currentThread();
            getMainExecutor().execute(()->{
                if(!jobs.remove(job,worker))return;
                if(job==11){
                    int count=cfg.getInt("manualRetries",0);
                    boolean again=error!=null&&error.retry&&count<Timing.MAX_RETRIES;
                    cfg.edit().putInt("manualRetries",again?count+1:0)
                        .putString("manualError",error==null?null:error.getMessage()).apply();
                    jobFinished(p,again);
                }else{
                    finishScheduled(job,error);
                    jobFinished(p,false);
                }
            });
        });
        jobs.put(job,running);running.start();return true;
    }
    @Override public boolean onStopJob(JobParameters p){
        Thread t=jobs.remove(p.getJobId());
        if(t!=null)t.interrupt();
        return true;
    }
}
