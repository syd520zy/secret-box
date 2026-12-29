package cn.anxin.courier;

import android.app.*;
import android.content.*;
import android.hardware.biometrics.*;
import android.os.*;
import android.text.InputType;
import android.view.*;
import android.widget.*;
import java.io.*;
import java.util.Locale;

public final class Courier extends PluginScreen {
    private boolean home;
    private CancellationSignal authentication;
    private boolean signing;

    @Override protected void onResume(){
        super.onResume();
        if(home)dashboard();
    }
    @Override public void onCreate(Bundle state){
        super.onCreate(state);
        home=true;
    }
    @Override protected void onDestroy(){
        if(authentication!=null)authentication.cancel();
        super.onDestroy();
    }
    @Override void back(){
        if(home)finish();
        else if(signing)feedback("正在签到，请稍候");
        else dashboard();
    }
    private void refresh(){
        if(home&&!isFinishing()&&!isDestroyed())dashboard();
    }
    private void dashboard(){
        home=true;
        heading("备份助手");
        refreshButton(v->{refresh();feedback("已刷新本机状态");});
        SharedPreferences p=Upload.prefs(this);
        String base=Upload.base(this);
        int count=Upload.queue(this).length;
        boolean planned=p.getBoolean("weekly",false), failed=p.getBoolean("failed",false);
        String title=base.isEmpty()?"设置你的备份服务":failed?"定时同步未成功":
            count>0?count+" 份备份等待上传":p.getLong("uploaded",0)>0?"最近同步成功":"尚未上传备份";
        banner(failed||base.isEmpty()?"server":count>0||p.getLong("uploaded",0)==0?"upload":"cloud",title,
            base.isEmpty()?"先配置连接，或直接用恢复码取回备份。":
            failed?"请检查网络和快照授权。待上传 "+count+" 份":
            count>0?"连接非计费网络后自动尝试上传。":
            p.getLong("uploaded",0)==0?"选择完整备份上传，或开启定时同步。":"最近同步  "+date(p.getLong("uploaded",0)));
        section("个人备份");
        menu("server","连接设置",base.isEmpty()?"未配置":base,LINK,PALE,v->connection());
        menu("upload","上传备份",count>0?"等待上传 "+count+" 份":"选择个人完整备份",GREEN,0xffe8f9ec,v->pick());
        menu("time","定时同步",planned?"下次  "+date(p.getLong("due",0)):"未开启",0xffa96a04,0xfffff3d7,v->schedule());
        menu("download","从云端恢复","使用一次性恢复码",0xff8051cd,0xfff1eaff,
            v->startActivityForResult(new Intent(this,Recovery.class),3));
        section("家庭传承");
        menu("check","本人签到",signing?"签到中":"最近签到  "+date(p.getLong("confirmed",0)),GREEN,0xffe8f9ec,v->checkIn());
        menu("family","传承管理","联系人、触发规则和只读包",LINK,PALE,
            v->startActivity(new Intent(this,Family.class)));
    }
    private void connection(){
        home=false;
        heading("连接设置");
        banner("server","备份服务","仅使用独立上传令牌，请勿填写主密码或助记词。");
        section("服务信息");
        EditText server=field("HTTPS 服务地址",false);
        server.setInputType(InputType.TYPE_CLASS_TEXT|InputType.TYPE_TEXT_VARIATION_URI);
        server.setText(Upload.base(this));server.setHint("https://example.com");
        EditText upload=field("独立上传令牌",true);
        if(!Upload.base(this).isEmpty())label("已保存令牌。更新连接时请重新填写。");
        submit("保存连接",v->{
            String dest=server.getText().toString().trim().replaceAll("/+$","");
            if(upload.length()<32){feedback("请填写完整的上传令牌");return;}
            if(!Upload.base(this).isEmpty()&&!dest.equals(Upload.base(this))&&
                (Upload.queue(this).length>0||Upload.prefs(this).getBoolean("weekly",false))){
                feedback("请先停用定时同步并等待上传队列清空");return;
            }
            try{
                Upload.configure(this,dest,upload.getText().toString().trim());
                upload.setText("");dashboard();feedback("已保存连接设置");
            }catch(Exception e){feedback("保存失败，请检查 HTTPS 地址和令牌");}
        });
    }
    private void pick(){
        if(Upload.base(this).isEmpty()){connection();feedback("上传前请先配置连接");return;}
        new AlertDialog.Builder(this).setTitle("上传个人完整备份")
            .setMessage("所选加密包会在非计费网络下上传至 "+Upload.base(this)+"。只读包请到传承管理中指定联系人。")
            .setNegativeButton("取消",null).setPositiveButton("选择文件",(dialog,i)->{
                try{startActivityForResult(new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*"),1);}
                catch(Exception e){feedback("无法打开文件选择器");}
            }).show();
    }
    private String clock(int[] time){
        return String.format(Locale.ROOT,"本地时间  %02d:%02d",time[0],time[1]);
    }
    private void schedule(){
        home=false;
        heading("定时同步");
        banner("time","自动上传加密快照","请先在安心匣授权读取快照。到点后等待非计费网络，超过 30 分钟跳过本次。");
        section("同步计划");
        SharedPreferences prefs=Upload.prefs(this);
        Switch enabled=toggle("开启定时同步",prefs.getBoolean("weekly",false));
        Spinner day=new Spinner(this);
        day.setContentDescription("同步频率");day.setMinimumHeight(dp(48));
        day.setAdapter(new ArrayAdapter<>(this,android.R.layout.simple_spinner_dropdown_item,
            new String[]{"每天","每周一","每周二","每周三","每周四","每周五","每周六","每周日"}));
        day.setSelection(prefs.getInt("day",7));put(day);
        int[] time={prefs.getInt("hour",9),prefs.getInt("minute",0)};
        Button timer=action(clock(time),v->new TimePickerDialog(this,(picker,h,m)->{
            time[0]=h;time[1]=m;((Button)v).setText(clock(time));
        },time[0],time[1],true).show());
        Runnable toggle=()->{
            int visibility=enabled.isChecked()?View.VISIBLE:View.GONE;
            day.setVisibility(visibility);timer.setVisibility(visibility);
        };
        enabled.setOnCheckedChangeListener((v,on)->toggle.run());toggle.run();
        label("设备同步不会替代本人签到。");
        submit("保存计划",v->{
            if(!enabled.isChecked()){Upload.stopPlan(this);dashboard();feedback("定时同步已关闭");return;}
            if(Upload.base(this).isEmpty()){feedback("请先在连接设置中配置服务");return;}
            new AlertDialog.Builder(this).setTitle("确认定时同步").setMessage("包含钱包的完整加密快照将上传至 "+Upload.base(this)+"。每次传输后结束连接，助手仍有系统联网权限。")
                .setPositiveButton("确认",(d,i)->{
                    try{Upload.configurePlan(this,day.getSelectedItemPosition(),time[0],time[1]);dashboard();feedback("已保存同步计划");}
                    catch(Exception e){feedback("计划设置失败");}
                }).setNegativeButton("取消",null).show();
        });
    }
    private void checkIn(){
        if(signing)return;
        if(Upload.base(this).isEmpty()){connection();feedback("签到前请先配置连接");return;}
        home=false;
        heading("本人签到");
        banner("check","确认本人在线","签到会取消等待中的传承。签到令牌只用于本次验证。");
        section("身份验证");
        label(Upload.base(this));
        EditText checkin=field("独立签到令牌",true);
        submit("验证并签到",v->{
            if(signing)return;
            String token=checkin.getText().toString().trim();checkin.setText("");
            if(token.length()<32){feedback("请填写完整的签到令牌");return;}
            signing=true;
            authentication=new CancellationSignal();
            new BiometricPrompt.Builder(this).setTitle("确认本人签到")
                .setAllowedAuthenticators(BiometricManager.Authenticators.BIOMETRIC_STRONG | BiometricManager.Authenticators.DEVICE_CREDENTIAL)
                .build().authenticate(authentication,getMainExecutor(),new BiometricPrompt.AuthenticationCallback(){
                    @Override public void onAuthenticationError(int error,CharSequence message){
                        signing=false;feedback(message.toString());
                    }
                    @Override public void onAuthenticationSucceeded(BiometricPrompt.AuthenticationResult result){
                        if(isDestroyed()||isFinishing())return;
                        v.setEnabled(false);((Button)v).setText("正在签到…");
                        new Thread(()->{
                            try{Upload.send(Courier.this,null,token);runOnUiThread(()->{
                                signing=false;if(!isDestroyed()&&!isFinishing()){dashboard();feedback("签到成功");}
                            });}catch(Exception e){runOnUiThread(()->{
                                signing=false;v.setEnabled(true);((Button)v).setText("验证并签到");feedback("签到失败，请检查网络并重试");
                            });}
                        }).start();
                    }
                });
        });
    }
    @Override protected void onActivityResult(int request,int result,Intent data){
        super.onActivityResult(request,result,data);
        if(request==3){
            if(result==RESULT_OK&&data!=null){setResult(RESULT_OK,data);finish();}
            return;
        }
        if(request==1&&result==RESULT_OK&&data!=null&&data.getData()!=null&&"content".equals(data.getData().getScheme())){
            new Thread(()->{
                try(InputStream in=getContentResolver().openInputStream(data.getData())){
                    Upload.enqueue(this,in);runOnUiThread(this::refresh);feedback("已加入上传队列");
                }catch(Exception e){feedback("请选择个人加密备份，并检查大小或队列空间");}
            }).start();
        }
    }
}
