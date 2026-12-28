package cn.anxin.local;

import android.os.ParcelFileDescriptor;
import android.util.Base64;
import java.io.*;

/** No paths from JavaScript. Consume the paired plugin's read-once descriptor in bounded chunks. */
final class Incoming {
    private InputStream stream;
    private int size;
    synchronized void accept(ParcelFileDescriptor descriptor)throws IOException{
        close();
        if(descriptor==null)throw new IOException();
        long length=descriptor.getStatSize();
        if(length<=0||length>64L*1024*1024){descriptor.close();throw new IOException();}
        stream=new ParcelFileDescriptor.AutoCloseInputStream(descriptor);
        size=(int)length;
    }
    synchronized int size(){return size;}
    synchronized String read(){
        if(stream==null)return "";
        try{
            byte[] chunk=new byte[192*1024];
            int count=stream.read(chunk);
            if(count>0)return Base64.encodeToString(chunk,0,count,Base64.URL_SAFE|Base64.NO_PADDING|Base64.NO_WRAP);
        }catch(IOException ignored){}
        close();return "";
    }
    synchronized void close(){
        if(stream!=null)try{stream.close();}catch(IOException ignored){}
        stream=null;size=0;
    }
}
