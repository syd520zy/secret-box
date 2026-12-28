package cn.anxin.courier;

import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.util.*;
import java.util.regex.*;
import javax.net.ssl.HttpsURLConnection;

/** Only the two existing recovery forms. Never execute HTML, follow links or use upload credentials. */
final class RecoveryClient {
    static final String DEFAULT_BASE = "";
    private static final Pattern TICKET = Pattern.compile("name=\"ticket\" value=\"([A-Za-z0-9_-]{43})\"");
    private static final Pattern VERSION = Pattern.compile("name=\"version\" value=\"([1-9][0-9]{0,18})\">\\s*"
        +"<strong>([0-9]{4}-[0-9]{2}-[0-9]{2} [0-9]{2}:[0-9]{2})</strong>\\s*"
        +"<small>版本 \\1 · ([0-9,]{1,10}) KB</small>");
    private static final byte[] MAGIC = "ANX-LOCAL-1\npersonal\nPK\003\004".getBytes(StandardCharsets.US_ASCII);
    static final int MAX = 64*1024*1024;
    final String base;
    private volatile HttpsURLConnection active;
    private volatile boolean closed;

    static final class Choice {
        final String version, stamp, size;
        Choice(Matcher match){version=match.group(1);stamp=match.group(2);size=match.group(3);}
    }
    static final class Page {
        final List<Choice> versions = new ArrayList<>();
        private final String ticket;
        Page(String html)throws IOException{
            Matcher t=TICKET.matcher(html);
            if(!t.find())throw new IOException();
            ticket=t.group(1);
            if(t.find())throw new IOException();
            Matcher m=VERSION.matcher(html);
            while(m.find()){
                if(versions.size()>=8)throw new IOException();
                versions.add(new Choice(m));
            }
            if(versions.isEmpty())throw new IOException();
        }
        String selection(Choice c){
            if(!versions.contains(c))throw new IllegalArgumentException();
            return "ticket="+ticket+"&version="+c.version;
        }
    }
    static final class Failure extends IOException {
        final int status;
        Failure(int status){this.status=status;}
    }

    RecoveryClient(String url){
        base=url.trim().replaceAll("/+$","");
        URI u=URI.create(base);
        if(!"https".equals(u.getScheme())||u.getHost()==null||u.getUserInfo()!=null||
           u.getQuery()!=null||u.getFragment()!=null||!u.getRawPath().matches("[a-zA-Z0-9/_-]*"))
            throw new IllegalArgumentException();
    }
    static String normalize(String code){
        String raw=code.trim().replace("-","").replace(" ","").toUpperCase(Locale.ROOT);
        if(!raw.matches("[0-9A-F]{32}"))throw new IllegalArgumentException();
        return raw;
    }
    void close(){
        closed=true;
        HttpsURLConnection conn=active;
        if(conn!=null)conn.disconnect();
    }
    private void post(String path,String form,boolean file,OutputStream out)throws IOException{
        if(closed)throw new InterruptedIOException();
        HttpsURLConnection c=(HttpsURLConnection)new URL(base+path).openConnection();
        active=c;
        try{
            if(closed)throw new InterruptedIOException();
            c.setConnectTimeout(12000);c.setReadTimeout(60000);
            c.setInstanceFollowRedirects(false);c.setUseCaches(false);
            c.setRequestMethod("POST");c.setDoOutput(true);
            c.setRequestProperty("Content-Type","application/x-www-form-urlencoded");
            c.setRequestProperty("Accept-Encoding","identity");
            c.setRequestProperty("Connection","close");
            byte[] bytes=form.getBytes(StandardCharsets.US_ASCII);
            c.setFixedLengthStreamingMode(bytes.length);
            try(OutputStream body=c.getOutputStream()){body.write(bytes);}
            int status=c.getResponseCode();
            if(status!=200)throw new Failure(status);
            String type=c.getContentType();
            String expected=file?"application/octet-stream":"text/html";
            if(type==null||!type.split(";")[0].trim().equalsIgnoreCase(expected))throw new IOException();
            try(InputStream in=c.getInputStream()){copy(in,out,c.getContentLengthLong(),file);}
        }finally{active=null;c.disconnect();}
    }
    static void copy(InputStream in,OutputStream out,long length,boolean file)throws IOException{
        int limit=file?MAX:65536;
        if(length>limit)throw new IOException();
        int total=0;
        byte[] buffer=new byte[65536];
        for(int n;(n=in.read(buffer))!=-1;){
            if(Thread.currentThread().isInterrupted()||total+n>limit)throw new IOException();
            if(file)for(int i=0;i<n&&total+i<MAGIC.length;i++){
                if(buffer[i]!=MAGIC[total+i])throw new IOException();
            }
            total+=n;
            out.write(buffer,0,n);
        }
        if((file&&total<=MAGIC.length)||(length>=0&&length!=total))throw new IOException();
    }
    Page redeem(String code)throws IOException{
        ByteArrayOutputStream buffer=new ByteArrayOutputStream();
        post("/restore","code="+normalize(code),false,buffer);
        return new Page(buffer.toString("UTF-8"));
    }
    void download(Page p,Choice choice,OutputStream out)throws IOException{
        post("/restore/file",p.selection(choice),true,out);
    }
}
