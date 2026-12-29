package cn.anxin.local;

import android.app.*;
import android.content.*;
import android.hardware.biometrics.*;
import android.net.Uri;
import android.os.*;
import android.provider.CalendarContract;
import android.security.keystore.*;
import android.util.Base64;
import android.view.*;
import android.webkit.*;
import android.widget.FrameLayout;
import android.widget.TextView;
import android.widget.Toast;
import java.io.*;
import java.security.KeyStore;
import javax.crypto.*;
import javax.crypto.spec.GCMParameterSpec;

public final class Vault extends Activity {
    private static final String HOME="https://vault.invalid/index.html";
    private WebView view;
    private TextView splash;
    private boolean started;
    private final Runnable timeout=()->startupFailed("AX-START");
    private ValueCallback<Uri[]> selection;
    private byte[] output;
    private final ScanPages pages=new ScanPages();
    private final Incoming incoming=new Incoming();
    private final Local local=new Local();
    private long pickerDeadline;
    private final BackgroundLock background=new BackgroundLock();
    private long transition;
    private boolean stopped;
    private final Runnable expireBackground=()->{
        if(stopped && background.expired(SystemClock.elapsedRealtime())){
            clearPending();
            CameraCapture.clear(this);
            lock();
        }
    };
    private CancellationSignal prompt;
    private volatile String sharedText;
    private static final String CLIP_OWNER="cn.anxin.local.COPY_ID";
    // Only a random id and elapsed time survive the write, never the copied value.
    private static ClipboardLease pendingClip;
    private final Runnable clearClip=this::clearExpiredCopy;
    private volatile boolean focused;
    @Override public void onWindowFocusChanged(boolean hasFocus){
        super.onWindowFocusChanged(hasFocus);
        focused=hasFocus;
        if(hasFocus)clearExpiredCopy();
    }
    private void clearExpiredCopy(){
        if(view==null || !focused)return;
        synchronized(ClipboardLease.class){
            ClipboardLease lease=pendingClip;
            if(lease==null)return;
            view.removeCallbacks(clearClip);
            long remaining=lease.remaining(SystemClock.elapsedRealtime());
            if(remaining>0){view.postDelayed(clearClip,remaining);return;}
            try{
                ClipboardManager manager=getSystemService(ClipboardManager.class);
                ClipDescription desc=manager.getPrimaryClipDescription();
                PersistableBundle extras=desc==null?null:desc.getExtras();
                if(extras!=null && lease.owns(extras.getString(CLIP_OWNER),desc.getTimestamp()))
                    manager.clearPrimaryClip();
                pendingClip=null;
            }catch(RuntimeException ignored){/* The next focus event can retry. */}
        }
    }
    private final Runnable expireText=()->sharedText=null;
    private void receiveText(Intent intent){
        boolean selection=Intent.ACTION_PROCESS_TEXT.equals(intent.getAction());
        if((!selection && !Intent.ACTION_SEND.equals(intent.getAction())) || !"text/plain".equals(intent.getType()))return;
        try {
            CharSequence value=intent.getCharSequenceExtra(selection?Intent.EXTRA_PROCESS_TEXT:Intent.EXTRA_TEXT);
            String text=value==null?null:value.toString();
            if(text==null || text.isEmpty() || text.length()>100000){
                toast("仅可接收 10 万字以内的纯文字");return;
            }
            sharedText=text;
            view.removeCallbacks(expireText);
            view.postDelayed(expireText,300000);
            if(started)view.evaluateJavascript("window.sharedTextReady?.()",null);
        }catch(RuntimeException e){toast("无法读取分享的文字");}
        finally {setIntent(new Intent(this,Vault.class));}
    }
    @Override protected void onNewIntent(Intent intent){
        super.onNewIntent(intent);
        receiveText(intent);
    }
    private void toast(String msg){ runOnUiThread(()->Toast.makeText(this,msg,Toast.LENGTH_LONG).show()); }
    @Override public void onCreate(Bundle saved){
        super.onCreate(saved);
        CameraCapture.clear(this);
        new File(getCacheDir(),"scan.pdf").delete();
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        view=new WebView(this);
        if(Build.VERSION.SDK_INT>=33){
            getOnBackInvokedDispatcher().registerOnBackInvokedCallback(
                android.window.OnBackInvokedDispatcher.PRIORITY_DEFAULT,this::navigateBack);
        }
        if(saved==null)receiveText(getIntent());
        view.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO_EXCLUDE_DESCENDANTS);
        WebSettings s=view.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setBlockNetworkLoads(true);
        s.setCacheMode(WebSettings.LOAD_NO_CACHE);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        view.setWebViewClient(new WebViewClient(){
            @Override public boolean shouldOverrideUrlLoading(WebView v,WebResourceRequest r){return true;}
            @Override public WebResourceResponse shouldInterceptRequest(WebView v,WebResourceRequest r){
                // No external resources are needed, including for first paint.
                return new WebResourceResponse("text/plain","UTF-8",new ByteArrayInputStream(new byte[0]));
            }
        });
        view.setWebChromeClient(new WebChromeClient(){
            @Override public boolean onShowFileChooser(WebView w,ValueCallback<Uri[]> cb,FileChooserParams p){
                if(selection!=null)selection.onReceiveValue(null);
                selection=cb;
                boolean images=java.util.Arrays.asList(p.getAcceptTypes()).contains("image/*");
                if(images&&p.isCaptureEnabled())choose(CameraCapture.intent(Vault.this),3);
                else choose(new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                    .setType(images?"image/*":"*/*"),1);
                return true;
            }
        });
        view.addJavascriptInterface(local,"Offline");
        FrameLayout root=new FrameLayout(this);
        root.addView(view);
        splash=new TextView(this);
        splash.setBackgroundColor(0xfff6f5ef);
        splash.setTextColor(0xff306049);
        splash.setGravity(Gravity.CENTER);
        splash.setTextSize(17);
        splash.setText("安心匣\n正在打开本地资料库…");
        root.addView(splash);
        setContentView(root);
        try(InputStream in=getAssets().open("index.html");ByteArrayOutputStream html=new ByteArrayOutputStream()){
            byte[] chunk=new byte[16384];
            for(int n;(n=in.read(chunk))!=-1;)html.write(chunk,0,n);
            // Retain the original secure IndexedDB origin without navigating to a network URL.
            view.postDelayed(timeout,15000);
            view.loadDataWithBaseURL(HOME,html.toString("UTF-8"),"text/html","UTF-8",HOME);
        }catch(IOException e){startupFailed("AX-ASSET");}
    }
    private void startupFailed(String code){
        if(started||isFinishing()||isDestroyed())return;
        view.removeCallbacks(timeout);
        android.content.pm.PackageInfo w=WebView.getCurrentWebViewPackage();
        splash.setText("未能打开离线界面\n"+code+" · WebView "+(w==null?"不可用":w.versionName)+
            "\n请更新系统 WebView，保留应用数据\n\n轻触重试");
        splash.setOnClickListener(v->recreate());
    }
    private void choose(Intent i,int request){
        pickerDeadline=SystemClock.elapsedRealtime()+BackgroundLock.LIMIT;
        try{startActivityForResult(i,request);}
        catch(ActivityNotFoundException|SecurityException e){clearPending();toast("无法打开系统文件选择器，请检查可用应用");}
    }
    private void clearPending(){
        if(selection!=null){selection.onReceiveValue(null);selection=null;}
        if(output!=null){java.util.Arrays.fill(output,(byte)0);output=null;}
    }
    @Override protected void onActivityResult(int request,int result,Intent data){
        super.onActivityResult(request,result,data);
        if(request==43){
            if(result==RESULT_OK&&data!=null){
                try{
                    String id=data.getStringExtra("recovered");
                    if(!local.hasHelper()||id==null||!id.matches("[a-f0-9-]{36}"))throw new IOException();
                    Uri uri=Uri.parse("content://cn.anxin.courier.recovered/"+id);
                    incoming.accept(getContentResolver().openFileDescriptor(uri,"r"));
                }catch(Exception e){toast("未能接收加密备份，请检查助手版本");}
            }
            return;
        }
        if(request==42){
            if(getPackageManager().canRequestPackageInstalls())install();
            else {toast("未授权安装，离线功能不受影响");}
            return;
        }
        if(SystemClock.elapsedRealtime()>=pickerDeadline){clearPending();lock();toast("选择文件超时，已锁定资料库");return;}
        if(request==3){
            Uri shot=result==RESULT_OK?CameraCapture.finish(this):null;
            if(shot==null)CameraCapture.clear(this);
            if(selection!=null){selection.onReceiveValue(shot==null?null:new Uri[]{shot});selection=null;}
            return;
        }
        Uri uri=result==RESULT_OK&&data!=null?data.getData():null;
        if(uri!=null&&"content".equals(uri.getScheme())){
            if(request==1&&selection!=null){selection.onReceiveValue(new Uri[]{uri});selection=null;}
            if(request==2&&output!=null){
                byte[] bytes=output;output=null;
                new Thread(()->{
                    try(OutputStream stream=getContentResolver().openOutputStream(uri,"wt")){
                        stream.write(bytes);
                        stream.flush();
                    }catch(Exception e){toast("保存失败，请检查空间或重新选择位置");return;}
                    finally{java.util.Arrays.fill(bytes,(byte)0);}
                    toast("已写入所选位置");
                }).start();
            }
        }else if(request==2 && output!=null){
            toast(result==RESULT_CANCELED?"已取消保存":"保存位置不可用，请重新选择");
        }
        clearPending();
    }
    private void lock(){
        if(prompt!=null){prompt.cancel();prompt=null;}
        if(started)view.evaluateJavascript("window.lockVault?.()",null);
    }
    @Override protected void onStop(){
        stopped=true;
        transition++;
        view.setAlpha(0f);
        background.leave(SystemClock.elapsedRealtime());
        view.removeCallbacks(expireBackground);
        view.postDelayed(expireBackground,BackgroundLock.LIMIT);
        super.onStop();
    }
    @Override protected void onResume(){
        super.onResume();
        boolean returning=stopped;
        stopped=false;
        view.removeCallbacks(expireBackground);
        final long version=++transition;
        // Handler callbacks can be delayed during sleep. Check before showing any old frame.
        if(background.resume(SystemClock.elapsedRealtime())){
            clearPending();
            CameraCapture.clear(this);
            lock();
        }
        if(!started){view.setAlpha(1f);return;}
        view.evaluateJavascript("window.resumeVault?.("+returning+");window.refreshPermission?.()",ignored->{
            if(stopped||version!=transition||isDestroyed())return;
            view.postVisualStateCallback(version,new WebView.VisualStateCallback(){
                @Override public void onComplete(long id){
                    if(!stopped&&transition==id&&!isDestroyed())view.setAlpha(1f);
                }
            });
        });
    }
    @Override public void onRequestPermissionsResult(int code,String[] permissions,int[] results){
        super.onRequestPermissionsResult(code,permissions,results);
        view.evaluateJavascript("window.refreshPermission?.()",null);
    }
    private boolean navigatingBack;
    @Override public void onBackPressed(){navigateBack();}
    private void navigateBack(){
        if(navigatingBack || isDestroyed() || stopped)return;
        if(!started){moveTaskToBack(true);return;}
        navigatingBack=true;
        final long before=transition;
        view.evaluateJavascript("window.navigateBack?.()",handled->{
            navigatingBack=false;
            // Only an explicit root response may background the activity.
            if("false".equals(handled)&&before==transition&&!isDestroyed()&&!stopped)moveTaskToBack(true);
        });
    }
    @Override protected void onDestroy(){transition++;view.removeCallbacks(expireBackground);pages.close();CameraCapture.clear(this);focused=false;view.removeCallbacks(clearClip);sharedText=null;view.removeCallbacks(expireText);view.removeCallbacks(timeout);clearPending();incoming.close();view.destroy();super.onDestroy();}
    private static byte[] decode(String s){return Base64.decode(s,Base64.URL_SAFE|Base64.NO_WRAP);}
    private static String encode(byte[] b){return Base64.encodeToString(b,Base64.URL_SAFE|Base64.NO_PADDING|Base64.NO_WRAP);}
    private void install(){
        try{
            if(!getPackageManager().canRequestPackageInstalls()){
                startActivityForResult(new Intent(android.provider.Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                    Uri.parse("package:"+getPackageName())),42);
                return;
            }
            BundledPlugin.prepare(this);
            startActivity(new Intent(Intent.ACTION_VIEW).setDataAndType(BundledPlugin.URI,BundledPlugin.MIME)
                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION));
        }catch(Exception e){toast("助手签名校验失败或系统不支持安装");}
    }
    // Discover candidates only when requested. Never send the draft to a share target.
    private void chooseNotesApp(){
        android.content.pm.PackageManager pm=getPackageManager();
        java.util.LinkedHashMap<String,String> apps=new java.util.LinkedHashMap<>();
        Intent create=new Intent("android.intent.action.CREATE_NOTE");
        Intent share=new Intent(Intent.ACTION_SEND).setType("text/plain");
        for(Intent query:new Intent[]{create,share}){
            for(android.content.pm.ResolveInfo info:pm.queryIntentActivities(query,0)){
                android.content.pm.ApplicationInfo app=info.activityInfo.applicationInfo;
                String pkg=app.packageName;
                if(pkg.equals(getPackageName())||apps.containsKey(pkg)||!info.activityInfo.exported)continue;
                String name=app.loadLabel(pm).toString().replaceAll("[\\p{Cntrl}]+"," ").trim();
                if(query==share&&!name.toLowerCase(java.util.Locale.ROOT).matches(".*(笔记|筆記|记事|記事|便签|便箋|便簽|备忘|備忘|随记|note|memo|keep|메모|노트|メモ).*"))continue;
                if(pm.getLaunchIntentForPackage(pkg)!=null)apps.put(pkg,name);
            }
        }
        AlertDialog.Builder dialog=new AlertDialog.Builder(this).setTitle("本机笔记分享")
            .setNegativeButton("取消",null);
        if(apps.isEmpty()){
            dialog.setMessage("请打开常用的笔记应用，选中笔记，选择分享为文字，再选择安心匣。也可直接粘贴多行文字。");
        }else{
            String[] packages=apps.keySet().toArray(new String[0]);
            dialog.setItems(apps.values().toArray(new String[0]),(d,i)->{
                Intent launch=pm.getLaunchIntentForPackage(packages[i]);
                if(launch!=null){
                    try{toast("解锁笔记后全选文字，点“用安心匣识别”或分享为文本");startActivity(launch);return;}
                    catch(ActivityNotFoundException|SecurityException ignored){}
                }
                toast("无法打开，请从笔记应用分享文字到安心匣");
            });
        }
        dialog.show();
    }
    private final class Local {
        @JavascriptInterface public void finishScan(){pages.close();CameraCapture.clear(Vault.this);}
        @JavascriptInterface public int openPdf(String data){return pages.open(Vault.this,data);}
        @JavascriptInterface public String pdfPage(int index){return pages.page(index);}
        @JavascriptInterface public String ocrAsset(String name){
            if(!"ocr.js".equals(name)&&!"chi_sim.gz".equals(name)&&!"eng.gz".equals(name))return "";
            try(InputStream in=getAssets().open(name);ByteArrayOutputStream out=new ByteArrayOutputStream()){
                byte[] b=new byte[16384];
                for(int n;(n=in.read(b))!=-1;)out.write(b,0,n);
                return name.equals("ocr.js")?out.toString("UTF-8"):encode(out.toByteArray());
            }catch(IOException e){return "";}
        }
        @JavascriptInterface public long elapsedTime(){return SystemClock.elapsedRealtime();}
        @JavascriptInterface public void openLocalNotes(){runOnUiThread(Vault.this::chooseNotesApp);}
        @JavascriptInterface public boolean hasText(){return sharedText!=null;}
        @JavascriptInterface public String takeText(){String text=sharedText;sharedText=null;return text==null?"":text;}
        @JavascriptInterface public void discardText(){sharedText=null;}
        @JavascriptInterface public void pageReady(){
            runOnUiThread(()->{
                if(started||isDestroyed())return;
                started=true;
                view.removeCallbacks(timeout);
                splash.setVisibility(View.GONE);
                view.setVisibility(View.VISIBLE);
            });
        }
        @JavascriptInterface public int recoverySize(){return incoming.size();}
        @JavascriptInterface public String recoveryChunk(){return incoming.read();}
        @JavascriptInterface public void endRecovery(){incoming.close();}
        @JavascriptInterface public void plugin(String section){
            runOnUiThread(()->{
                boolean restore="restore".equals(section);
                if("install".equals(section)){
                    boolean update=helperUpdateAvailable();
                    if(hasHelper()&&!update){toast("备份助手已是最新版本");return;}
                    new AlertDialog.Builder(Vault.this).setTitle(update?"更新备份助手":"安装备份助手")
                        .setMessage(update?"将使用内置安装包覆盖更新，保留连接设置和同步计划。请在系统安装界面确认更新。":
                            "助手具有独立的联网权限。安装后默认不上传，需另行授权加密快照。系统可能要求允许本次安装，安装后可在系统设置关闭该权限。")
                        .setNegativeButton("取消",null).setPositiveButton("继续",(d,i)->{install();}).show();
                    return;
                }
                if(!hasHelper()){toast("请安装同签名备份助手");return;}
                String screen=restore?"Recovery":"family".equals(section)?"Family":"Courier";
                // Do not pass any record, key, URI or WebView state across the app boundary.
                view.evaluateJavascript("window.lockVault?.()",ignored->{
                    try{startActivityForResult(new Intent().setClassName(BundledPlugin.PACKAGE,BundledPlugin.PACKAGE+"."+screen),43);}
                    catch(Exception e){toast("无法启动助手，请检查版本");}
                });
            });
        }
        @JavascriptInterface public boolean helperUpdateAvailable(){
            if(!hasHelper())return false;
            try{
                return getPackageManager().getPackageInfo(BundledPlugin.PACKAGE,0).getLongVersionCode()
                    <getPackageManager().getPackageInfo(getPackageName(),0).getLongVersionCode();
            }catch(android.content.pm.PackageManager.NameNotFoundException e){return false;}
        }
        @JavascriptInterface public boolean hasHelper(){
            return getPackageManager().checkSignatures(getPackageName(),"cn.anxin.courier")
                == android.content.pm.PackageManager.SIGNATURE_MATCH;
        }
        @JavascriptInterface public boolean stage(String data){
            android.util.AtomicFile file=new android.util.AtomicFile(new File(getNoBackupFilesDir(),"weekly.axb"));
            if(data.isEmpty()){file.delete();return !file.getBaseFile().exists();}
            try{
                byte[] bytes=decode(data);
                FileOutputStream stream=file.startWrite();
                try{stream.write(bytes);file.finishWrite(stream);return true;}
                catch(Exception e){file.failWrite(stream);return false;}
            }catch(Exception e){return false;}
        }
        @JavascriptInterface public void schedule(String json){Alarms.schedule(Vault.this,json);}
        @JavascriptInterface public boolean notifications(){return Alarms.permitted(Vault.this);}
        @JavascriptInterface public boolean notificationsEnabled(){return Alarms.enabled(Vault.this);}
        @JavascriptInterface public void setNotifications(boolean on){
            runOnUiThread(()->{
                if(isDestroyed())return;
                Alarms.setEnabled(Vault.this,on);
                view.evaluateJavascript("window.refreshPermission?.()",null);
                if(!on || notifications())return;
                final String permission="android.permission.POST_NOTIFICATIONS";
                SharedPreferences prefs=getSharedPreferences("alarms",0);
                if(Build.VERSION.SDK_INT>=33 && checkSelfPermission(permission)!=android.content.pm.PackageManager.PERMISSION_GRANTED
                        && (!prefs.getBoolean("asked",false) || shouldShowRequestPermissionRationale(permission))){
                    prefs.edit().putBoolean("asked",true).apply();
                    requestPermissions(new String[]{permission},10);
                    return;
                }
                boolean channel=getSystemService(NotificationManager.class).areNotificationsEnabled()
                        && Alarms.channelBlocked(Vault.this);
                Intent settings=new Intent(channel?android.provider.Settings.ACTION_CHANNEL_NOTIFICATION_SETTINGS:
                        android.provider.Settings.ACTION_APP_NOTIFICATION_SETTINGS)
                        .putExtra(android.provider.Settings.EXTRA_APP_PACKAGE,getPackageName());
                if(channel)settings.putExtra(android.provider.Settings.EXTRA_CHANNEL_ID,"tasks");
                try{startActivity(settings);}
                catch(ActivityNotFoundException e){toast("请在系统设置中允许安心匣发送通知");}
            });
        }
        @JavascriptInterface public void calendar(long start,String day){
            runOnUiThread(()->{
                Intent i=new Intent(Intent.ACTION_INSERT,CalendarContract.Events.CONTENT_URI)
                    .putExtra(CalendarContract.EXTRA_EVENT_BEGIN_TIME,start).putExtra(CalendarContract.EXTRA_EVENT_END_TIME,start+900000)
                    .putExtra(CalendarContract.Events.TITLE,"安心匣待办").putExtra(CalendarContract.Events.DESCRIPTION,"请解锁查看事项，截止 "+day);
                try{startActivity(i);}catch(ActivityNotFoundException e){toast("未找到日历应用");}
            });
        }
        @JavascriptInterface public void write(String name,String bytes){
            runOnUiThread(()->{
                output=decode(bytes);
                    String mime=name.matches("reminder-[0-9]+[.]ics")?"text/calendar":"application/octet-stream";
                    choose(new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                        .setType(mime).putExtra(Intent.EXTRA_TITLE,new File(name).getName()),2);
            });
        }
        @JavascriptInterface public boolean copyField(String value){
            if(!focused||value==null||value.isEmpty()||value.length()>100000)return false;
            synchronized(ClipboardLease.class){
                try{
                    ClipboardManager manager=getSystemService(ClipboardManager.class);
                    String id=java.util.UUID.randomUUID().toString();
                    ClipData clip=ClipData.newPlainText("安心匣",value);
                    PersistableBundle extras=new PersistableBundle();
                    extras.putBoolean(ClipDescription.EXTRA_IS_SENSITIVE,true);
                    extras.putString(CLIP_OWNER,id);
                    clip.getDescription().setExtras(extras);
                    manager.setPrimaryClip(clip);
                    ClipDescription saved=manager.getPrimaryClipDescription();
                    if(saved==null || saved.getExtras()==null || !id.equals(saved.getExtras().getString(CLIP_OWNER)))return false;
                    pendingClip=new ClipboardLease(id,saved.getTimestamp(),SystemClock.elapsedRealtime());
                    view.post(clearClip);
                    return true;
                }catch(RuntimeException ignored){return false;}
            }
        }
        @JavascriptInterface public boolean bioEnabled(){
            SharedPreferences prefs=getSharedPreferences("bio",0);
            return prefs.contains("iv") && prefs.contains("key");
        }
        @JavascriptInterface public void disableBio(){runOnUiThread(()->{
            try{KeyStore ks=KeyStore.getInstance("AndroidKeyStore");ks.load(null);ks.deleteEntry("local");
                getSharedPreferences("bio",0).edit().clear().apply();view.evaluateJavascript("window.bioChanged?.()",null);toast("已关闭");}
            catch(Exception e){toast("无法关闭，请重试");}
        });}
        @JavascriptInterface public void biometric(String value,int request,String purpose){
            runOnUiThread(()->bio(value,request,purpose));
        }
    }
    private void fallback(int request,boolean setup){
        if(isDestroyed())return;
        if(setup)toast("未启用生物识别");
        else view.evaluateJavascript("window.bioFallback?.("+request+")",null);
    }
    private void bio(String value,int request,String purpose){
        if(prompt!=null){prompt.cancel();prompt=null;}
        boolean setup=!value.isEmpty();
        if(stopped||isFinishing()||isDestroyed()){fallback(request,setup);return;}
        SharedPreferences prefs=getSharedPreferences("bio",0);
        try {
            Cipher cipher=Cipher.getInstance("AES/GCM/NoPadding");
            if(setup){
                KeyGenerator gen=KeyGenerator.getInstance("AES","AndroidKeyStore");
                gen.init(new KeyGenParameterSpec.Builder("local",KeyProperties.PURPOSE_ENCRYPT|KeyProperties.PURPOSE_DECRYPT)
                    .setBlockModes("GCM").setEncryptionPaddings("NoPadding").setUserAuthenticationRequired(true)
                    .setUserAuthenticationParameters(0,KeyProperties.AUTH_BIOMETRIC_STRONG).setInvalidatedByBiometricEnrollment(true).build());
                cipher.init(Cipher.ENCRYPT_MODE,gen.generateKey());
            }else{
                KeyStore ks=KeyStore.getInstance("AndroidKeyStore");ks.load(null);
                cipher.init(Cipher.DECRYPT_MODE,ks.getKey("local",null),new GCMParameterSpec(128,decode(prefs.getString("iv",""))));
            }
            final CancellationSignal current=new CancellationSignal();
            prompt=current;
            final BiometricAttempts attempts=new BiometricAttempts();
            Runnable usePassword=()->{
                if(current!=prompt)return;
                prompt=null;
                current.cancel();
                fallback(request,setup);
            };
            new BiometricPrompt.Builder(this).setTitle("安心匣 · "+purpose)
                .setAllowedAuthenticators(BiometricManager.Authenticators.BIOMETRIC_STRONG)
                .setNegativeButton(setup?"取消":"使用主密码",getMainExecutor(),(d,i)->usePassword.run()).build()
                .authenticate(new BiometricPrompt.CryptoObject(cipher),current,getMainExecutor(),new BiometricPrompt.AuthenticationCallback(){
                    @Override public void onAuthenticationFailed(){
                        if(attempts.failed())usePassword.run();
                    }
                    @Override public void onAuthenticationError(int code,CharSequence message){
                        usePassword.run();
                    }
                    @Override public void onAuthenticationSucceeded(BiometricPrompt.AuthenticationResult result){
                        if(current!=prompt || current.isCanceled())return;
                        prompt=null;
                        try{
                            if(setup){
                                byte[] wrapped=cipher.doFinal(decode(value));
                                prefs.edit().putString("iv",encode(cipher.getIV())).putString("key",encode(wrapped)).apply();view.evaluateJavascript("window.bioChanged?.()",null);toast("已开启");
                            }else{
                                byte[] raw=cipher.doFinal(decode(prefs.getString("key","")));
                                view.evaluateJavascript("window.bioOpen('"+encode(raw)+"',"+request+")",null);
                                java.util.Arrays.fill(raw,(byte)0);
                            }
                        }catch(Exception e){fallback(request,setup);}
                    }
                });
        }catch(Exception e){
            prompt=null;
            fallback(request,setup);
        }
    }
}
