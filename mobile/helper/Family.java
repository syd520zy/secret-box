package cn.anxin.courier;

import android.app.*;
import android.content.*;
import android.net.Uri;
import android.os.*;
import android.widget.*;
import java.io.*;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.*;
import javax.net.ssl.HttpsURLConnection;
import org.json.*;

public final class Family extends PluginScreen {
    private String token="",base="",pending;
    private final OwnerAccess ownerAccess=new OwnerAccess();
    private boolean busy;
    private int generation;
    private final Handler handler=new Handler(Looper.getMainLooper());
    private final Runnable timeout=()->lock();
    @Override public void onCreate(Bundle state){super.onCreate(state);lock();}
    @Override protected void onStop(){super.onStop();if(pending==null)lock();}
    @Override protected void onDestroy(){ownerAccess.cancel();handler.removeCallbacks(timeout);super.onDestroy();}
    private void lock(){
        ownerAccess.cancel();generation++;busy=false;token="";pending=null;handler.removeCallbacks(timeout);
        heading("家庭传承");
        base=Upload.base(this);
        if(base.isEmpty()){
            banner("server","尚未配置服务","请返回备份助手，先完成连接设置。");
            action("返回备份助手",v->back());return;
        }
        if(OwnerAccess.saved(this,OwnerAccess.Role.MANAGE)){
            banner("family","管理家庭传承","验证本人后查看联系人和触发规则，退出后需重新验证。");
            submit("验证并进入",v->{
                if(busy)return;
                ownerAccess.verify(this,OwnerAccess.Role.MANAGE,"",credential->{
                    token=credential;request(null,null,null);
                });
            });
            return;
        }
        banner("family","管理家庭传承","可在连接设置一次配对。此处手填的管理令牌仅本次使用。");
        section("管理验证");
        label(base);
        EditText secret=field("家庭管理令牌",true);
        submit("连接并查看",v->{
            if(busy)return;
            token=secret.getText().toString().trim();secret.setText("");
            if(token.length()<32){token="";feedback("请检查管理令牌");return;}
            request(null,null,null);
        });
    }
    private static JSONObject params(String... values){
        Map<String,String> data=new HashMap<>();
        for(int i=0;i<values.length;i+=2)data.put(values[i],values[i+1]);
        return new JSONObject(data);
    }
    private void confirm(String text,Runnable next){
        int version=generation;
        new AlertDialog.Builder(this).setTitle("确认操作").setMessage(text).setNegativeButton("取消",null)
            .setPositiveButton("确认",(d,i)->{if(version==generation&&!token.isEmpty())next.run();}).show();
    }
    private void verify(String key,String email){
        EditText code=field("邮箱验证码",true);
        actions("发送验证码",v->confirm("向 "+email+" 发送验证邮件？",()->request(params("action","challenge","id",key),null,null)),
            "确认邮箱",v->{
            if(code.getText().toString().trim().isEmpty()){feedback("请填写邮箱验证码");return;}
            String value=code.getText().toString().trim();code.setText("");
            request(params("action","verify","id",key,"code",value),null,null);
        });
    }
    private String stamp(JSONObject o,String k){return date((long)(1000*o.optDouble(k,0)));}
    private void render(JSONObject state)throws JSONException{
        heading("家庭传承");
        refreshButton(v->request(null,null,null));
        banner("check",state.isNull("warned")?"未进入等待期":"已进入等待期，请本人签到取消",
            "最近签到  "+stamp(state,"last")+"\n设备同步  "+stamp(state,"device"));
        action("结束管理",v->lock());
        boolean owner=state.getBoolean("ownerVerified");
        section(owner?"本人邮箱 · 已验证":"本人邮箱 · 待验证");
        value(state.getString("owner"));
        if(!owner)verify("owner",state.getString("owner"));
        section("触发规则");
        EditText days=field("失联天数",false),grace=field("预警后等待天数",false);
        days.setInputType(2);grace.setInputType(2);
        String savedDays=state.getString("days"),savedGrace=state.getString("grace");
        days.setText(savedDays);grace.setText(savedGrace);
        label("从上次本人签到开始计时，两项均为 1～365 天。");
        actions("重置",v->{days.setText(savedDays);grace.setText(savedGrace);},"保存规则",v->{
            try{
                int d=Integer.parseInt(days.getText().toString()),g=Integer.parseInt(grace.getText().toString());
                if(d<1||g<1||d>365||g>365)throw new IllegalArgumentException();
                JSONObject data=params("action","rules").put("days",d).put("grace",g);
                confirm("失联 "+d+" 天提醒本人，再等待 "+g+" 天交付。修改不会重置签到时间。",()->request(data,null,null));
            }catch(Exception e){feedback("请填写有效天数");}
        });
        section("联系人与资料包");
        label("请先在安心匣 → 我的 → 导出部分资料，核对字段。只读包口令请线下单独交付。");
        JSONArray people=state.getJSONArray("contacts");
        for(int n=0;n<people.length();n++){
            JSONObject person=people.getJSONObject(n);
            String id=UUID.fromString(person.getString("id")).toString(),email=person.getString("email");
            boolean verified=person.getBoolean("verified");
            section(person.getString("name"));
            value(email);
            label((verified?"已验证":"待验证")+" · 最近上传  "+stamp(person,"uploaded")+
                (person.getBoolean("sent")?" · 已发送":""));
            if(!verified)verify(id,email);
            else if(owner)action("指定或替换只读包",v->confirm("将选中的只读包绑定至 "+email+"。请确认已在线下交付独立口令。",()->{
                pending=id;
                try{startActivityForResult(new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*"),20);}
                catch(ActivityNotFoundException e){pending=null;feedback("未找到文件选择器");}
            }));
            action("撤销并移除联系人",v->confirm("撤销 "+email+" 的链接和服务器交付包。已下载的副本无法撤回。",()->request(params("action","remove","id",id),null,null))).setTextColor(RED);
        }
        section("添加联系人");
        EditText name=field("称呼",false),address=field("接收邮箱",false);
        address.setInputType(android.text.InputType.TYPE_CLASS_TEXT|android.text.InputType.TYPE_TEXT_VARIATION_EMAIL_ADDRESS);
        actions("清空",v->{name.setText("");address.setText("");},"添加联系人",v->request(params("action","add","name",name.getText().toString().trim(),"email",address.getText().toString().trim()),null,null));
    }
    private static byte[] read(InputStream in,int limit)throws IOException{
        ByteArrayOutputStream result=new ByteArrayOutputStream();
        byte[] buf=new byte[16384];
        for(int n;(n=in.read(buf))>0;){
            if(result.size()+n>limit)throw new IOException();
            result.write(buf,0,n);
        }
        return result.toByteArray();
    }
    private static String transfer(String url,String auth,String method,byte[] payload,String hash)throws Exception{
        HttpsURLConnection conn=(HttpsURLConnection)new URL(url).openConnection();
        conn.setInstanceFollowRedirects(false);conn.setUseCaches(false);conn.setConnectTimeout(12000);conn.setReadTimeout(60000);
        conn.setRequestProperty("Connection","close");conn.setRequestProperty("Authorization","Bearer "+auth);
        conn.setRequestMethod(method);
        try{
            if(payload!=null){
                conn.setDoOutput(true);conn.setFixedLengthStreamingMode(payload.length);
                conn.setRequestProperty("Content-Type",hash==null?"application/json":"application/octet-stream");
                if(hash!=null)conn.setRequestProperty("X-SHA256",hash);
                try(OutputStream out=conn.getOutputStream()){out.write(payload);}
            }
            int rc=conn.getResponseCode();
            if(rc!=200)throw new IOException("HTTP "+rc);
            try(InputStream in=conn.getInputStream()){return new String(read(in,256*1024),StandardCharsets.UTF_8);}
        }finally{conn.disconnect();}
    }
    private void request(JSONObject data,String id,Uri file){
        if(busy||token.isEmpty())return;
        final int version=generation;
        final String url=base+"/family",auth=token;
        busy=true;handler.removeCallbacks(timeout);handler.postDelayed(timeout,300000);
        new Thread(()->{
            try{
                if(file!=null){
                    byte[] bytes;
                    try(InputStream in=getContentResolver().openInputStream(file)){bytes=read(in,Upload.LIMIT);}
                    if(!new String(bytes,0,Math.min(32,bytes.length),StandardCharsets.ISO_8859_1).startsWith("ANX-LOCAL-1\nselection\nPK\003\004"))
                        throw new IllegalArgumentException();
                    String hash=Upload.hash(bytes);
                    if(!hash.equals(transfer(url+"/package/"+id,auth,"PUT",bytes,hash)))throw new IOException();
                }
                JSONObject result=new JSONObject(transfer(url,auth,data==null?"GET":"POST",data==null?null:data.toString().getBytes(StandardCharsets.UTF_8),null));
                runOnUiThread(()->{
                    if(version!=generation)return;
                    busy=false;
                    try{render(result);if(data!=null||file!=null)feedback("操作成功");}
                    catch(Exception e){lock();feedback("服务版本不兼容");}
                });
            }catch(Exception e){
                runOnUiThread(()->{
                    if(version!=generation)return;
                    busy=false;
                    if(e instanceof IllegalArgumentException){feedback("仅接受导出部分资料生成的只读包");return;}
                    String code=e.getMessage();
                    if("HTTP 401".equals(code)||"HTTP 403".equals(code))lock();
                    feedback("HTTP 409".equals(code)?"请检查联系人是否重复、邮箱验证和本人签到状态":
                        "HTTP 429".equals(code)?"操作频繁，请稍后重试":"操作未确认，请检查令牌、网络或验证码并刷新");
                });
            }
        }).start();
    }
    @Override protected void onActivityResult(int request,int result,Intent data){
        super.onActivityResult(request,result,data);
        String id=pending;pending=null;
        if(id!=null&&request==20&&result==RESULT_OK&&data!=null&&data.getData()!=null&&"content".equals(data.getData().getScheme()))
            request(null,id,data.getData());
    }
}
