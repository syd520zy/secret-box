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

public final class Courier extends Activity {
    private LinearLayout layout;
    private TextView status;
    private EditText server,upload,checkin;
    private void feedback(String message){runOnUiThread(()->{Toast.makeText(this,message,Toast.LENGTH_LONG).show();refresh();});}
    private TextView label(String value){
        TextView t=new TextView(this);t.setText(value);t.setTextSize(16);t.setPadding(0,24,0,16);layout.addView(t);return t;
    }
    private EditText field(String hint,boolean secret){
        EditText f=new EditText(this);f.setHint(hint);f.setSingleLine();
        if(secret)f.setInputType(InputType.TYPE_CLASS_TEXT|InputType.TYPE_TEXT_VARIATION_PASSWORD);
        layout.addView(f);return f;
    }
    private void action(String name,View.OnClickListener listener){
        Button b=new Button(this);b.setText(name);b.setOnClickListener(listener);layout.addView(b);
    }
    private String date(String key){
        long value=Upload.prefs(this).getLong(key,0);
        return value==0?"暂无":DateFormat.getDateTimeInstance().format(new Date(value));
    }
    private void refresh(){
        status.setText("服务地址  "+Upload.base(this)+"\n等待上传  "+Upload.queue(this).length+
            " 份\n最近上传  "+date("uploaded")+"\n本人签到  "+date("confirmed")+"\n每周自动上传  "+(Upload.prefs(this).getBoolean("weekly",false)?"已开启":"未开启")+
            (Upload.prefs(this).getBoolean("failed",false)?"\n上次自动上传失败，请检查连接和快照":""));
    }
    @Override public void onCreate(Bundle state){
        super.onCreate(state);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        ScrollView root=new ScrollView(this);
        layout=new LinearLayout(this);layout.setOrientation(LinearLayout.VERTICAL);layout.setPadding(48,48,48,48);
        layout.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO_EXCLUDE_DESCENDANTS);
        root.addView(layout);setContentView(root);
        label("安心匣 · 备份助手").setTextSize(26);
        status=label("");
        label("只接收离线版已加密的包。不要输入主密码、备份口令或助记词。");
        server=field("HTTPS 服务地址",false);server.setText(Upload.base(this));
        upload=field("独立上传令牌",true);
        action("保存连接设置",v->{
            try{
                Upload.configure(this,server.getText().toString().trim().replaceAll("/+$",""),upload.getText().toString().trim());
                feedback("已保存");
            }catch(Exception e){feedback("请检查 HTTPS 地址、令牌或等待上传完成");}
            upload.setText("");
        });
        label("选择一份新快照后，助手会在非计费网络下自动上传并重试。请定期在主程序生成最新快照。");
        action("选择加密的 .axb 文件",v->{
            if(Upload.base(this).isEmpty()){feedback("请先配置服务");return;}
            try{startActivityForResult(new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*"),1);}
            catch(Exception e){feedback("无法打开文件选择器");}
        });
        action("开启 / 停用每周自动上传",v->{
            if(Upload.base(this).isEmpty()){feedback("请先配置服务");return;}
            boolean enable=!Upload.prefs(this).getBoolean("weekly",false);
            new AlertDialog.Builder(this).setTitle(enable?"授权上传每周快照":"停用自动上传")
                .setMessage(enable?"请先在离线版启用自动快照。包含钱包的个人密文将发送到 "+Upload.base(this):"已上传的文件将保留。")
                .setPositiveButton("确认",(d,i)->{
                    try{Upload.enable(this,enable);refresh();}catch(Exception e){feedback("计划设置失败");}
                }).setNegativeButton("取消",null).show();
        });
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
                        new Thread(()->{try{Upload.send(Courier.this,null,token);feedback("签到成功");}
                            catch(Exception e){feedback("签到失败，请检查网络并重试");}}).start();
                    }
                });
        });
    }
    @Override protected void onResume(){super.onResume();refresh();}
    @Override protected void onActivityResult(int request,int result,Intent data){
        super.onActivityResult(request,result,data);
        if(result==RESULT_OK&&data!=null&&data.getData()!=null&&"content".equals(data.getData().getScheme())){
            new Thread(()->{
                try(InputStream in=getContentResolver().openInputStream(data.getData())){
                    Upload.enqueue(this,in);feedback("已加入上传队列");
                }catch(Exception e){feedback("请检查加密包、大小或队列空间");}
            }).start();
        }
    }
}
