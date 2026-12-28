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
    private boolean picking;
    private boolean recoverAfterInstall;
    private final Incoming incoming=new Incoming();
    private final Local local=new Local();
    private long pickerDeadline;
    private volatile long pickerLimitMs=300000L;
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
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        view=new WebView(this);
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
                choose(new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*"),1);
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
        picking=true;pickerDeadline=SystemClock.elapsedRealtime()+pickerLimitMs;
        try{startActivityForResult(i,request);}
        catch(ActivityNotFoundException|SecurityException e){picking=false;clearPending();toast("无法打开系统文件选择器，请检查可用应用");}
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
            else {recoverAfterInstall=false;toast("未授权安装，离线功能不受影响");}
            return;
        }
        picking=false;
        if(SystemClock.elapsedRealtime()>=pickerDeadline){clearPending();lock();toast("选择文件超时，已锁定资料库");return;}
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
        super.onStop();
        if(!picking){view.setVisibility(View.INVISIBLE);lock();}
    }
    @Override protected void onResume(){
        super.onResume();
        if(view!=null&&started){
            view.evaluateJavascript("void 0",ignored->view.setVisibility(View.VISIBLE));
            view.evaluateJavascript("window.refreshPermission?.()",null);
            if(recoverAfterInstall&&local.hasHelper()){
                recoverAfterInstall=false;
                local.plugin("restore");
            }
        }
    }
    @Override public void onRequestPermissionsResult(int code,String[] permissions,int[] results){
        super.onRequestPermissionsResult(code,permissions,results);
        view.evaluateJavascript("window.refreshPermission?.()",null);
    }
    @Override public void onBackPressed(){lock();}
    @Override protected void onDestroy(){focused=false;view.removeCallbacks(clearClip);sharedText=null;view.removeCallbacks(expireText);view.removeCallbacks(timeout);clearPending();incoming.close();view.destroy();super.onDestroy();}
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
        }catch(Exception e){recoverAfterInstall=false;toast("助手签名校验失败或系统不支持安装");}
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
        @JavascriptInterface public void pickerTimeout(int minutes){
            // Keep the existing five-minute ceiling for pending plaintext.
            pickerLimitMs=Math.min(5,Math.max(1,minutes))*60000L;
        }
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
                if("install".equals(section)||(restore&&!hasHelper())){
                    new AlertDialog.Builder(Vault.this).setTitle("安装备份助手")
                        .setMessage("助手具有独立的联网权限。安装后默认不上传，需另行授权加密快照。系统可能要求允许本次安装，安装后可在系统设置关闭该权限。")
                        .setNegativeButton("取消",null).setPositiveButton("继续",(d,i)->{recoverAfterInstall=restore;install();}).show();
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
        @JavascriptInterface public boolean notifications(){return getSystemService(NotificationManager.class).areNotificationsEnabled();}
        @JavascriptInterface public void permission(){
            runOnUiThread(()->{
                if(Build.VERSION.SDK_INT>=33&&!notifications())requestPermissions(new String[]{"android.permission.POST_NOTIFICATIONS"},10);
                else toast(notifications()?"通知已开启":"请在系统设置允许通知");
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
        @JavascriptInterface public void biometric(String value,int request){runOnUiThread(()->bio(value,request));}
    }
    private void bio(String value,int request){
        if(prompt!=null){prompt.cancel();prompt=null;}
        boolean setup=!value.isEmpty();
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
            new BiometricPrompt.Builder(this).setTitle(setup?"启用生物识别":"安心匣 · 验证身份")
                .setAllowedAuthenticators(BiometricManager.Authenticators.BIOMETRIC_STRONG)
                .setNegativeButton("取消",getMainExecutor(),(d,i)->{}).build()
                .authenticate(new BiometricPrompt.CryptoObject(cipher),prompt,getMainExecutor(),new BiometricPrompt.AuthenticationCallback(){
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
                        }catch(Exception e){toast("请使用主密码");}
                    }
                });
        }catch(Exception e){toast("生物识别未设置或不可用，请使用主密码");}
    }
}
