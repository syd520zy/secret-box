package cn.anxin.courier;

import android.app.*;
import android.content.*;
import android.hardware.biometrics.*;
import android.os.*;
import android.text.InputType;
import android.view.*;
import android.widget.*;
import java.io.*;
import java.text.DateFormat;
import java.util.Date;

public final class Courier extends PluginScreen {
    private TextView status;
    private EditText server,upload,checkin;
    private void refresh(){
        SharedPreferences p=Upload.prefs(this);
        status.setText("服务  "+(Upload.base(this).isEmpty()?"尚未配置":Upload.base(this))+
            "\n等待上传  "+Upload.queue(this).length+" 份\n最近同步  "+date(p.getLong("uploaded",0))+
            "\n本人签到  "+date(p.getLong("confirmed",0))+"\n计划同步  "+(p.getBoolean("weekly",false)?date(p.getLong("due",0)):"未开启")+
            (p.getBoolean("failed",false)?"\n上次同步未成功，请检查网络或快照授权":""));
    }
    @Override public void onCreate(Bundle state){
        super.onCreate(state);
        heading("备份助手");
        status=label("");
        action("从云端恢复",v->startActivityForResult(new Intent(this,Recovery.class),3));
        primary("家庭传承",v->startActivity(new Intent(this,Family.class)));
        label("连接设置 · 仅使用独立服务令牌，切勿填写主密码或助记词");
        server=field("HTTPS 服务地址",false);server.setText(Upload.base(this));
        upload=field("独立上传令牌",true);
        action("保存连接设置",v->{
            try{
                Upload.configure(this,server.getText().toString().trim().replaceAll("/+$",""),upload.getText().toString().trim());
                refresh();feedback("已保存");
            }catch(Exception e){feedback("请检查 HTTPS 地址、令牌或等待上传完成");}
            upload.setText("");
        });
        label("个人备份 · 手选上传会在非计费网络下排队重试。只读包请在家庭传承中指定联系人。");
        action("选择个人完整备份",v->{
            if(Upload.base(this).isEmpty()){feedback("请先配置服务");return;}
            try{startActivityForResult(new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*"),1);}
            catch(Exception e){feedback("无法打开文件选择器");}
        });
        label("定时同步 · 先在安心匣授权读取加密快照。到点后等待非计费网络，超过 30 分钟跳过本次。设备在线记录不会替代本人签到。");
        Spinner day=new Spinner(this);
        day.setAdapter(new ArrayAdapter<>(this,android.R.layout.simple_spinner_dropdown_item,
            new String[]{"每天","每周一","每周二","每周三","每周四","每周五","每周六","每周日"}));
        SharedPreferences prefs=Upload.prefs(this);
        day.setSelection(prefs.getInt("day",7));put(day);
        int[] time={prefs.getInt("hour",9),prefs.getInt("minute",0)};
        Button timer=action(String.format(java.util.Locale.ROOT,"本地时间  %02d:%02d",time[0],time[1]),null);
        timer.setOnClickListener(v->new TimePickerDialog(this,(picker,h,m)->{
            time[0]=h;time[1]=m;timer.setText(String.format(java.util.Locale.ROOT,"本地时间  %02d:%02d",h,m));
        },time[0],time[1],true).show());
        primary("启用或修改定时同步",v->{
            if(Upload.base(this).isEmpty()){feedback("请先保存连接设置");return;}
            new AlertDialog.Builder(this).setTitle("确认定时同步").setMessage("包含钱包的完整加密快照将上传至 "+Upload.base(this)+"。每次传输后结束连接，助手仍有系统联网权限。")
                .setPositiveButton("确认",(d,i)->{
                    try{Upload.configurePlan(this,day.getSelectedItemPosition(),time[0],time[1]);refresh();}
                    catch(Exception e){feedback("计划设置失败");}
                }).setNegativeButton("取消",null).show();
        });
        action("停用定时同步",v->{Upload.stopPlan(this);refresh();});
        action("刷新状态",v->refresh());
        label("只有本人签到会取消等待中的传承。签到令牌不保存在设备。");
        checkin=field("独立签到令牌",true);
        action("验证本人并签到",v->{
            String token=checkin.getText().toString().trim();checkin.setText("");
            if(token.length()<32||Upload.base(this).isEmpty()){feedback("请检查地址和签到令牌");return;}
            new BiometricPrompt.Builder(this).setTitle("确认本人签到")
                .setAllowedAuthenticators(BiometricManager.Authenticators.BIOMETRIC_STRONG | BiometricManager.Authenticators.DEVICE_CREDENTIAL)
                .build().authenticate(new CancellationSignal(),getMainExecutor(),new BiometricPrompt.AuthenticationCallback(){
                    @Override public void onAuthenticationSucceeded(BiometricPrompt.AuthenticationResult result){
                        new Thread(()->{try{Upload.send(Courier.this,null,token);runOnUiThread(Courier.this::refresh);feedback("签到成功");}
                            catch(Exception e){feedback("签到失败，请检查网络并重试");}}).start();
                    }
                });
        });
    }
    @Override protected void onResume(){super.onResume();refresh();}
    @Override protected void onActivityResult(int request,int result,Intent data){
        super.onActivityResult(request,result,data);
        if(request==3){
            if(result==RESULT_OK&&data!=null){setResult(RESULT_OK,data);finish();}
            return;
        }
        if(result==RESULT_OK&&data!=null&&data.getData()!=null&&"content".equals(data.getData().getScheme())){
            new Thread(()->{
                try(InputStream in=getContentResolver().openInputStream(data.getData())){
                    Upload.enqueue(this,in);runOnUiThread(this::refresh);feedback("已加入上传队列");
                }catch(Exception e){feedback("请选择个人加密备份，并检查大小或队列空间");}
            }).start();
        }
    }
}
