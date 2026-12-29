package cn.anxin.courier;

import android.app.AlertDialog;
import android.content.Intent;
import android.os.*;
import android.view.inputmethod.InputMethodManager;
import android.widget.*;
import java.io.*;
import java.util.*;

public final class Recovery extends PluginScreen {
    private RecoveryClient client;
    private RecoveryClient.Page page;
    private final Handler handler=new Handler(Looper.getMainLooper());
    private TextView status;
    private String server;
    private boolean busy;
    private long deadline;

    @Override public void onCreate(Bundle state){
        super.onCreate(state);
        server=Upload.base(this);
        if(server.isEmpty())server=RecoveryClient.DEFAULT_BASE;
        form("");
    }
    private void form(String message){
        page=null;
        busy=false;
        handler.removeCallbacks(clock);
        heading("从云端恢复");
        banner("download","取回加密备份","下载后自动返回安心匣，备份口令只在本机输入。");
        section("恢复验证");
        EditText address=field("HTTPS 备份服务地址",false);
        address.setText(server);
        address.setInputType(android.text.InputType.TYPE_CLASS_TEXT|android.text.InputType.TYPE_TEXT_VARIATION_URI);
        address.setHint("https://example.com");
        EditText code=field("一次性恢复码（8 组字符）",true);
        label("列出备份后，恢复码立即失效。请在 5 分钟内下载一个版本。没有备份时不会消耗恢复码。");
        status=label(message);
        if(message.isEmpty())status.setVisibility(android.view.View.GONE);
        else status.setTextColor(RED);
        submit("查看备份版本",v->{
            if(busy)return;
            String raw;
            try{raw=RecoveryClient.normalize(code.getText().toString());}
            catch(Exception e){feedback("请填写完整的 8 组恢复码");return;}
            try{client=new RecoveryClient(address.getText().toString());}
            catch(Exception e){feedback("请检查 HTTPS 备份服务地址");return;}
            server=client.base;
            code.setText("");
            getSystemService(InputMethodManager.class).hideSoftInputFromWindow(code.getWindowToken(),0);
            busy=true;
            address.setEnabled(false);code.setEnabled(false);v.setEnabled(false);
            status.setVisibility(android.view.View.VISIBLE);status.setTextColor(LINK);
            status.setText("正在查询备份…");
            RecoveryClient current=client;
            deadline=SystemClock.elapsedRealtime()+300000L;
            new Thread(()->{
                try{
                    RecoveryClient.Page result=current.redeem(raw);
                    runOnUiThread(()->{if(alive()){page=result;choices();}});
                }catch(Exception e){failed(e,false);}
            }).start();
        });
    }
    private boolean alive(){return !isFinishing()&&!isDestroyed();}
    private final Runnable clock=new Runnable(){
        @Override public void run(){
            if(page==null||!alive()||busy)return;
            long seconds=(deadline-SystemClock.elapsedRealtime())/1000;
            if(seconds<=0){form("选择时间已过，请使用另一枚恢复码。");return;}
            status.setText(String.format(Locale.ROOT,"剩余 %d:%02d  ·  可下载一次",seconds/60,seconds%60));
            handler.postDelayed(this,1000);
        }
    };
    private void choices(){
        busy=false;
        heading("选择一个备份");
        banner("download","选择备份版本","按上传时间排列（北京时间）。已有资料库仅可只读打开。");
        status=value("");status.setTextColor(LINK);
        section("可用备份");
        for(RecoveryClient.Choice choice:page.versions){
            String title=choice.stamp+"  ·  "+choice.size+" KB";
            menu("download",choice.stamp,(choice==page.versions.get(0)?"最新备份":"版本 "+choice.version)+" · "+choice.size+" KB",LINK,PALE,v->{
                if(busy||page==null)return;
                new AlertDialog.Builder(this).setTitle("下载这份加密备份？")
                    .setMessage(title+"\n本次只能下载一个版本，请保持网络连接。")
                    .setNegativeButton("取消",null)
                    .setPositiveButton("下载并返回安心匣",(d,i)->download(choice)).show();
            });
        }
        clock.run();
    }
    private void download(RecoveryClient.Choice choice){
        if(busy||page==null||SystemClock.elapsedRealtime()>=deadline)return;
        busy=true;handler.removeCallbacks(clock);
        heading("正在下载加密备份");
        banner("download",choice.stamp,choice.size+" KB");
        put(new ProgressBar(this));
        label("请保持连接，完成后自动返回安心匣。");
        RecoveryClient.Page selected=page;
        page=null;
        String id=UUID.randomUUID().toString();
        File f=Recovered.file(this,id);
        new Thread(()->{
            try{
                try(FileOutputStream stream=new FileOutputStream(f)){
                    client.download(selected,choice,stream);
                }
                runOnUiThread(()->{
                    if(!alive()){f.delete();return;}
                    Recovered.expire(f);
                    setResult(RESULT_OK,new Intent().putExtra("recovered",id));
                    finish();
                });
            }catch(Exception e){f.delete();failed(e,true);}
        }).start();
    }
    private void failed(Exception e,boolean downloading){
        int http=e instanceof RecoveryClient.Failure?((RecoveryClient.Failure)e).status:0;
        String msg=http==429?"操作频繁，请稍后再试。":
            !downloading&&http==404?"没有可用备份，请确认旧机已上传并核对服务地址。":
            !downloading&&http==403?"恢复码无效或已使用，请检查后重试。":
            downloading?"下载未完成，请检查网络并使用另一枚恢复码。":
            "未获取到版本，请检查服务地址和网络。若恢复码已使用，请换一枚。";
        runOnUiThread(()->{if(alive())form(msg);});
    }
    @Override protected void onDestroy(){
        handler.removeCallbacks(clock);
        if(client!=null)new Thread(client::close).start();
        super.onDestroy();
    }
}
