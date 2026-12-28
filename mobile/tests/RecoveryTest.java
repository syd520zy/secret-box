package cn.anxin.courier;

import java.io.*;
import java.nio.charset.StandardCharsets;

public final class RecoveryTest {
    interface Step {void run()throws Exception;}
    static void reject(Step s)throws Exception{
        try{s.run();throw new AssertionError("Accepted invalid data");}
        catch(IllegalArgumentException|IOException good){}
    }
    static void check(boolean ok){if(!ok)throw new AssertionError();}
    static void copy(byte[] input,long length)throws Exception{
        ByteArrayOutputStream output=new ByteArrayOutputStream();
        InputStream split=new ByteArrayInputStream(input){
            @Override public int read(byte[] block,int off,int count){return super.read(block,off,Math.min(3,count));}
        };
        RecoveryClient.copy(split,output,length,true);
        check(java.util.Arrays.equals(input,output.toByteArray()));
    }
    public static void main(String[] args)throws Exception{
        for(String bad:new String[]{"http://server","https://token@host","https://host/?token","https://host/#hash","https://host/../private"})
            reject(()->new RecoveryClient(bad));
        check(new RecoveryClient("https://host/backup/").base.equals("https://host/backup"));
        check(RecoveryClient.normalize("abcd-ABCD 0000-1111-2222-3333-4444-5555").length()==32);
        reject(()->RecoveryClient.normalize("wrong"));
        String ticket="ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopq";
        String html="<input name=\"ticket\" value=\""+ticket+"\">"+
          "<button name=\"version\" value=\"24\">\n<strong>2026-01-01 09:06</strong><small>版本 24 · 2,000 KB</small></button>";
        RecoveryClient.Page page=new RecoveryClient.Page(html);
        check(page.selection(page.versions.get(0)).equals("ticket="+ticket+"&version=24"));
        reject(()->new RecoveryClient.Page(html.replace("版本 24","版本 15")));
        reject(()->new RecoveryClient.Page(html+html));
        reject(()->new RecoveryClient.Page("no ticket"));
        byte[] valid="ANX-LOCAL-1\npersonal\nPK\003\004test".getBytes(StandardCharsets.US_ASCII);
        copy(valid,valid.length);
        reject(()->copy(valid,valid.length+1));
        reject(()->copy(valid,RecoveryClient.MAX+1));
        reject(()->copy("ANX-LOCAL-1\nselection\nPK\003\004test".getBytes(StandardCharsets.US_ASCII),-1));
        if(args.length==1){
            RecoveryClient remote=new RecoveryClient(args[0]);
            String code=new BufferedReader(new InputStreamReader(System.in)).readLine();
            RecoveryClient.Page choices=remote.redeem(code);
            remote.download(choices,choices.versions.get(0),System.out);
            reject(()->remote.download(choices,choices.versions.get(0),new ByteArrayOutputStream()));
            return;
        }
        System.out.println("PASS: native recovery forms, endpoint, code, version binding, personal-only streaming and size limits");
    }
}
