package cn.anxin.local;

import android.content.*;
import android.content.pm.*;
import android.database.*;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import android.provider.OpenableColumns;
import java.io.*;
import java.util.Arrays;

/** One immutable, embedded plugin. No web content, arbitrary paths or downloads. */
public final class BundledPlugin extends ContentProvider {
    static final Uri URI=Uri.parse("content://cn.anxin.local.install/helper.apk");
    static final String MIME="application/vnd.android.package-archive";
    static final String PACKAGE="cn.anxin.courier";
    private static File file(Context c){return new File(c.getCacheDir(),"bundled-assistant.apk");}
    static void prepare(Context c)throws Exception{
        File tmp=File.createTempFile("assistant",".apk",c.getCacheDir());
        try{
            try(InputStream in=c.getAssets().open("helper.apk");OutputStream out=new FileOutputStream(tmp)){
                byte[] buf=new byte[16384];
                for(int n;(n=in.read(buf))>0;)out.write(buf,0,n);
            }
            PackageManager pm=c.getPackageManager();
            PackageInfo plugin=pm.getPackageArchiveInfo(tmp.getAbsolutePath(),PackageManager.GET_SIGNING_CERTIFICATES);
            PackageInfo own=pm.getPackageInfo(c.getPackageName(),PackageManager.GET_SIGNING_CERTIFICATES);
            if(plugin==null||!PACKAGE.equals(plugin.packageName)||plugin.signingInfo==null||
               plugin.getLongVersionCode()!=own.getLongVersionCode()||
               !Arrays.equals(own.signingInfo.getApkContentsSigners(),plugin.signingInfo.getApkContentsSigners()))
                throw new SecurityException();
            if(!tmp.renameTo(file(c)))throw new IOException();
        }finally{tmp.delete();}
    }
    @Override public boolean onCreate(){return true;}
    @Override public String getType(Uri uri){return URI.equals(uri)?MIME:null;}
    @Override public ParcelFileDescriptor openFile(Uri uri,String mode)throws FileNotFoundException{
        if(!"r".equals(mode)||!URI.equals(uri))throw new FileNotFoundException();
        return ParcelFileDescriptor.open(file(getContext()),ParcelFileDescriptor.MODE_READ_ONLY);
    }
    @Override public Cursor query(Uri u,String[] p,String s,String[] a,String o){
        if(!URI.equals(u))return null;
        String[] columns=p==null?new String[]{OpenableColumns.DISPLAY_NAME,OpenableColumns.SIZE}:p;
        MatrixCursor cursor=new MatrixCursor(columns);
        MatrixCursor.RowBuilder row=cursor.newRow();
        for(String col:columns){
            if(OpenableColumns.DISPLAY_NAME.equals(col))row.add("helper.apk");
            else if(OpenableColumns.SIZE.equals(col))row.add(file(getContext()).length());
            else row.add(null);
        }
        return cursor;
    }
    @Override public Uri insert(Uri u,ContentValues v){throw new UnsupportedOperationException();}
    @Override public int update(Uri u,ContentValues v,String s,String[] a){throw new UnsupportedOperationException();}
    @Override public int delete(Uri u,String s,String[] a){throw new UnsupportedOperationException();}
}
