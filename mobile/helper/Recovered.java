package cn.anxin.courier;

import android.content.*;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.net.Uri;
import android.os.*;
import java.io.*;

/** The paired offline vault can claim only a completed, short-lived ciphertext, exactly once. */
public final class Recovered extends ContentProvider {
    static final long TTL=300000L;
    static File file(Context ctx,String id){return new File(ctx.getCacheDir(),"return-"+id+".axb");}
    static void expire(File f){
        new Handler(Looper.getMainLooper()).postDelayed(f::delete,TTL);
    }
    @Override public boolean onCreate(){
        File[] stale=getContext().getCacheDir().listFiles((dir,name)->name.startsWith("return-")&&name.endsWith(".axb"));
        if(stale!=null)for(File f:stale)if(System.currentTimeMillis()-f.lastModified()>=TTL)f.delete();
        return true;
    }
    @Override public synchronized ParcelFileDescriptor openFile(Uri uri,String mode)throws FileNotFoundException{
        Context c=getContext();
        String id=uri.getLastPathSegment();
        if(!"r".equals(mode)||!"cn.anxin.local".equals(getCallingPackage())||
           c.getPackageManager().checkSignatures(Binder.getCallingUid(),android.os.Process.myUid())!=PackageManager.SIGNATURE_MATCH||
           id==null||!id.matches("[a-f0-9-]{36}")||!uri.toString().equals("content://cn.anxin.courier.recovered/"+id))
            throw new SecurityException();
        File f=file(c,id);
        if(System.currentTimeMillis()-f.lastModified()>=TTL){f.delete();throw new FileNotFoundException();}
        ParcelFileDescriptor opened=ParcelFileDescriptor.open(f,ParcelFileDescriptor.MODE_READ_ONLY);
        if(!f.delete()){
            try{opened.close();}catch(IOException ignored){}
            throw new FileNotFoundException();
        }
        return opened;
    }
    @Override public String getType(Uri u){return "application/octet-stream";}
    @Override public Cursor query(Uri u,String[] p,String s,String[] a,String o){return null;}
    @Override public Uri insert(Uri u,ContentValues v){throw new SecurityException();}
    @Override public int update(Uri u,ContentValues v,String s,String[] a){throw new SecurityException();}
    @Override public int delete(Uri u,String s,String[] a){throw new SecurityException();}
}
