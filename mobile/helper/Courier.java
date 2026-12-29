package cn.anxin.courier;

import android.app.*;
import android.content.*;
import org.json.JSONObject;
import android.os.*;
import android.view.*;
import android.widget.*;
import java.io.*;
import java.util.Locale;

public final class Courier extends PluginScreen {
    private boolean home;
    private final OwnerAccess owner=new OwnerAccess();
    private boolean asking;
    private boolean signing;

    @Override protected void onResume(){
        super.onResume();
        if(home)dashboard();
    }
    @Override public void onCreate(Bundle state){
        super.onCreate(state);
        home=true;
        if(CheckinReminder.OPEN.equals(getIntent().getAction()))checkIn();
    }
    @Override protected void onDestroy(){
        owner.cancel();
        super.onDestroy();
    }
    @Override void back(){
        if(home||CheckinReminder.OPEN.equals(getIntent().getAction()))finish();
        else if(signing)feedback("正在签到，请稍候");
        else dashboard();
    }
    private void refresh(){
        if(home&&!isFinishing()&&!isDestroyed())dashboard();
    }
    private void dashboard(){
        owner.cancel();
        home=true;
        heading("备份助手");
        refreshButton(v->{refresh();feedback("已刷新本机状态");});
        SharedPreferences p=Upload.prefs(this);
        String base=Upload.base(this);
        int count=Upload.queue(this).length;
        boolean planned=p.getBoolean("weekly",false), failed=p.getBoolean("failed",false);
        long retry=p.getLong("nextAttempt",0);
        String manualError=count==0?null:p.getString("manualError",null);
        String title=base.isEmpty()?"设置你的备份服务":failed?(retry>0?"定时同步等待重试":"定时同步未成功"):
            count>0?count+" 份备份等待上传":p.getLong("uploaded",0)>0?"最近同步成功":"尚未上传备份";
        banner(failed||base.isEmpty()?"server":count>0||p.getLong("uploaded",0)==0?"upload":"cloud",title,
            base.isEmpty()?"先配置连接，或直接用恢复码取回备份。":
            failed?p.getString("failureReason","请检查网络或快照授权"):
            manualError!=null?manualError:
            count>0?(Upload.allowMobile(this)?"联网后自动尝试上传。":"连接非计费网络后自动尝试上传。"):
            p.getLong("uploaded",0)==0?"选择完整备份上传，或开启定时同步。":"最近同步  "+date(p.getLong("uploaded",0)));
        section("个人备份");
        menu("server","连接设置",base.isEmpty()?"未配对":OwnerAccess.saved(this,OwnerAccess.Role.CHECKIN)?"本机已配对":"已设置上传，点此配对签到和管理",LINK,PALE,v->connection());
        menu("upload","上传备份",count>0?"等待上传 "+count+" 份":"选择个人完整备份",GREEN,0xffe8f9ec,v->pick());
        menu("time","定时同步",planned?(retry>0?"重试  "+date(retry):"下次  "+date(p.getLong("due",0))):"未开启",0xffa96a04,0xfffff3d7,v->schedule());
        menu("download","从云端恢复","使用一次性恢复码",0xff8051cd,0xfff1eaff,
            v->startActivityForResult(new Intent(this,Recovery.class),3));
        if(manualError!=null&&p.getInt("manualRetries",0)==0){
            action("重试待上传备份",v->{
                try{Upload.scheduleManual(this);dashboard();feedback("已重新加入上传队列");}
                catch(RuntimeException e){feedback("暂时无法重试");}
            });
        }
        section("上传网络");
        Switch mobile=toggle("允许使用移动数据",Upload.allowMobile(this));
        mobile.setOnCheckedChangeListener((button,on)->{
            if(on==Upload.allowMobile(this))return;
            if(!on){saveNetwork(false);return;}
            new AlertDialog.Builder(this).setTitle("允许使用移动数据？")
                .setMessage("手动上传和定时同步都将允许使用移动数据和计费 Wi-Fi。等待中的备份也可能开始上传，重试会额外消耗流量。")
                .setNegativeButton("取消",(d,i)->mobile.setChecked(false))
                .setOnCancelListener(d->mobile.setChecked(false))
                .setPositiveButton("允许",(d,i)->saveNetwork(true)).show();
        });
        section("家庭传承");
        menu("check","本人签到",signing?"签到中":"最近签到  "+date(p.getLong("confirmed",0)),GREEN,0xffe8f9ec,v->checkIn());
        Switch weekly=toggle("每周日 09:00 提醒签到",CheckinReminder.enabled(this)&&CheckinReminder.allowed(this));
        weekly.setOnCheckedChangeListener((button,on)->{
            if(!on){CheckinReminder.set(this,false);feedback("已关闭签到提醒");return;}
            enableReminder();
        });
        if(CheckinReminder.enabled(this)&&!CheckinReminder.allowed(this))label("请在系统设置中允许签到通知");
        menu("family","传承管理","联系人、触发规则和只读包",LINK,PALE,
            v->startActivity(new Intent(this,Family.class)));
    }
    private void enableReminder(){
        if(Build.VERSION.SDK_INT>=33&&checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS)
            !=android.content.pm.PackageManager.PERMISSION_GRANTED){
            if(!asking){
                asking=true;
                requestPermissions(new String[]{android.Manifest.permission.POST_NOTIFICATIONS},91);
            }
            return;
        }
        if(CheckinReminder.allowed(this)){
            CheckinReminder.set(this,true);feedback("已开启每周签到提醒");
        }else feedback("请在系统设置中允许备份助手的签到通知");
        dashboard();
    }
    @Override public void onRequestPermissionsResult(int code,String[] permissions,int[] results){
        super.onRequestPermissionsResult(code,permissions,results);
        if(code!=91)return;
        asking=false;
        if(results.length>0&&results[0]==android.content.pm.PackageManager.PERMISSION_GRANTED)enableReminder();
        else{dashboard();feedback("未开启签到提醒，请在系统设置中允许通知");}
    }
    private void saveNetwork(boolean allow){
        try{
            Upload.changeNetwork(this,allow);
            feedback(allow?"已允许使用移动数据":"仅在非计费网络上传");
        }catch(RuntimeException e){feedback("网络设置未保存，请稍后重试");}
        dashboard();
    }
    private String networkLabel(){
        return Upload.allowMobile(this)?"可使用移动数据及计费 Wi-Fi":"仅使用非计费网络";
    }
    private void connection(){
        home=false;
        heading("连接设置");
        boolean paired=OwnerAccess.saved(this,OwnerAccess.Role.CHECKIN);
        banner("server",paired?"本机已配对":"一次配对","配对后可自动备份，签到和传承管理需分别验证本人。请勿输入资料库密码。");
        section("备份服务");
        EditText server=Upload.serverField(this,Upload.destination(this));
        if(paired){
            action("解除签到和管理配对",v->new AlertDialog.Builder(this).setTitle("解除配对？")
                .setMessage("清除本机签到和管理凭据，保留上传、提醒和服务器设置。")
                .setNegativeButton("取消",null).setPositiveButton("解除",(d,i)->{
                    try{OwnerAccess.forget(this);connection();}
                    catch(Exception e){feedback("清除失败，请重试");}
                }).show());
        }
        EditText input=field(paired?"更新设备配对信息":"设备配对信息",true);
        label("粘贴私有配置 helper.json 的完整内容。只需备份时，也可以仅填独立上传令牌。");
        SharedPreferences cfg=Upload.prefs(this);
        Switch auto=cfg.contains("weekly")?null:toggle("每周日 09:00 同步加密快照",true);
        if(auto!=null)label("需先在「我的」授权自动快照。"+networkLabel()+"，可能产生流量费用。");
        Switch remind=cfg.contains("remind")?null:toggle("每周日 09:00 提醒签到",true);
        submit("保存连接",v->{
            String dest=server==null?Upload.destination(this):server.getText().toString().trim().replaceAll("/+$","");
            String raw=input.getText().toString().trim();input.setText("");
            boolean full=raw.startsWith("{");
            try{
                String upload=raw,checkin="",manage="";
                if(full){
                    JSONObject json=new JSONObject(raw);
                    String endpoint=json.getString("base").replaceAll("/+$","");
                    if(dest.isEmpty())dest=endpoint;
                    if(!dest.equals(endpoint)){feedback("配对信息与服务地址不匹配");return;}
                    upload=json.getString("upload");checkin=json.getString("checkin");manage=json.getString("manage");
                    if(checkin.length()<32||manage.length()<32)throw new IllegalArgumentException();
                }
                if(!upload.matches("[A-Za-z0-9_+=./~-]{32,}")||checkin.matches("(?s).*[\r\n].*")||manage.matches("(?s).*[\r\n].*"))throw new IllegalArgumentException();
                Upload.configure(this,dest,upload,checkin,manage);
            }catch(Exception e){feedback("保存失败，请检查地址、配对信息和手机锁屏设置");return;}
            if(auto!=null){
                if(auto.isChecked()){
                    try{Upload.configurePlan(this,Timing.DAY,Timing.HOUR,Timing.MINUTE);}
                    catch(Exception e){dashboard();feedback("连接已保存，请重新设置同步计划");return;}
                }else Upload.stopPlan(this);
            }
            dashboard();
            if(remind!=null&&full){
                if(remind.isChecked())enableReminder();else CheckinReminder.set(this,false);
            }else feedback("已保存连接设置");
        });
    }
    private void pick(){
        if(Upload.base(this).isEmpty()){connection();feedback("上传前请先配置连接");return;}
        new AlertDialog.Builder(this).setTitle("上传个人完整备份")
            .setMessage("所选加密包将上传至 "+Upload.base(this)+"。"+networkLabel()+"。只读包请到传承管理中指定联系人。")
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
        banner("time","自动上传加密快照","请先在安心匣授权读取快照。"+networkLabel()+"，超过 30 分钟未启动会跳过本次。");
        section("同步计划");
        SharedPreferences prefs=Upload.prefs(this);
        Switch enabled=toggle("开启定时同步",prefs.getBoolean("weekly",false));
        Spinner day=new Spinner(this);
        day.setContentDescription("同步频率");day.setMinimumHeight(dp(48));
        day.setAdapter(new ArrayAdapter<>(this,android.R.layout.simple_spinner_dropdown_item,
            new String[]{"每天","每周一","每周二","每周三","每周四","每周五","每周六","每周日"}));
        day.setSelection(prefs.getInt("day",Timing.DAY));put(day);
        int[] time={prefs.getInt("hour",Timing.HOUR),prefs.getInt("minute",Timing.MINUTE)};
        Button timer=action(clock(time),v->new TimePickerDialog(this,(picker,h,m)->{
            time[0]=h;time[1]=m;((Button)v).setText(clock(time));
        },time[0],time[1],true).show());
        Runnable toggle=()->{
            int visibility=enabled.isChecked()?View.VISIBLE:View.GONE;
            day.setVisibility(visibility);timer.setVisibility(visibility);
        };
        enabled.setOnCheckedChangeListener((v,on)->toggle.run());toggle.run();
        label("应用不必打开。网络异常时最多重试两次。设备同步不会替代本人签到。");
        submit("保存计划",v->{
            if(!enabled.isChecked()){Upload.stopPlan(this);dashboard();feedback("定时同步已关闭");return;}
            if(Upload.base(this).isEmpty()){feedback("请先在连接设置中配置服务");return;}
            new AlertDialog.Builder(this).setTitle("确认定时同步").setMessage("包含钱包的完整加密快照将上传至 "+Upload.base(this)+"。"+networkLabel()+"。每次传输后结束连接，助手仍有系统联网权限。")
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
        boolean paired=OwnerAccess.saved(this,OwnerAccess.Role.CHECKIN);
        banner("check","确认本人在线","签到将重置失联计时，取消待交付并撤销仍有效的领取链接。");
        section("身份验证");
        label("最近签到  "+date(Upload.prefs(this).getLong("confirmed",0)));
        EditText checkin=paired?null:field("独立签到令牌",true);
        if(!paired)action("前往连接设置配对",v->connection());
        submit("验证并签到",v->{
            if(signing)return;
            String token=paired?"":checkin.getText().toString().trim();
            if(!paired)checkin.setText("");
            owner.verify(this,OwnerAccess.Role.CHECKIN,token,credential->{
                signing=true;
                v.setEnabled(false);((Button)v).setText("正在签到…");
                new Thread(()->{
                    try{
                        Upload.send(Courier.this,null,credential);
                        CheckinReminder.clear(Courier.this);
                        runOnUiThread(()->{
                            signing=false;
                            if(!isDestroyed()&&!isFinishing()){
                                feedback("签到成功");
                                if(CheckinReminder.OPEN.equals(getIntent().getAction()))finish();else dashboard();
                            }
                        });
                    }catch(Exception e){runOnUiThread(()->{
                        signing=false;v.setEnabled(true);((Button)v).setText("验证并签到");
                        feedback("签到未确认，请检查配对信息和网络后重试");
                    });}
                }).start();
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
