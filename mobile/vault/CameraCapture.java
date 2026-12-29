package cn.anxin.local;

import android.content.*;
import android.database.Cursor;
import android.database.MatrixCursor;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import android.provider.MediaStore;
import android.provider.OpenableColumns;
import java.io.*;
import java.util.UUID;

// A single private, short-lived camera target. No media-library or camera permission.
public final class CameraCapture extends ContentProvider {
    private static volatile Uri current;
    private static File path(Context c){return new File(c.getCacheDir(),"scan.jpg");}
    static synchronized void clear(Context c){
        if(current!=null)c.revokeUriPermission(current,Intent.FLAG_GRANT_WRITE_URI_PERMISSION|Intent.FLAG_GRANT_READ_URI_PERMISSION);
        current=null;
        path(c).delete();
    }
    static synchronized Intent intent(Context c){
        clear(c);
        current=Uri.parse("content://"+c.getPackageName()+".capture/"+UUID.randomUUID());
        Intent i=new Intent(MediaStore.ACTION_IMAGE_CAPTURE).putExtra(MediaStore.EXTRA_OUTPUT,current);
        i.setClipData(ClipData.newRawUri("image",current));
        return i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION|Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
    }
    static synchronized Uri finish(Context c){
        Uri uri=current;
        if(uri==null||path(c).length()==0){clear(c);return null;}
        c.revokeUriPermission(uri,Intent.FLAG_GRANT_READ_URI_PERMISSION|Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
        return uri;
    }
    public boolean onCreate(){return true;}
    public String getType(Uri uri){return uri.equals(current)?"image/jpeg":null;}
    public Cursor query(Uri uri,String[] cols,String sel,String[] args,String sort){
        if(!uri.equals(current))return null;
        if(cols==null)cols=new String[]{OpenableColumns.DISPLAY_NAME,OpenableColumns.SIZE};
        MatrixCursor out=new MatrixCursor(cols);
        MatrixCursor.RowBuilder r=out.newRow();
        for(String col:cols){
            if(OpenableColumns.DISPLAY_NAME.equals(col))r.add("scan.jpg");
            else if(OpenableColumns.SIZE.equals(col))r.add(path(getContext()).length());
            else r.add(null);
        }
        return out;
    }
    public ParcelFileDescriptor openFile(Uri uri,String mode)throws FileNotFoundException{
        if(!uri.equals(current))throw new FileNotFoundException();
        return ParcelFileDescriptor.open(path(getContext()),mode.contains("w")?
            ParcelFileDescriptor.MODE_CREATE|ParcelFileDescriptor.MODE_READ_WRITE|ParcelFileDescriptor.MODE_TRUNCATE:ParcelFileDescriptor.MODE_READ_ONLY);
    }
    public Uri insert(Uri u,ContentValues v){throw new UnsupportedOperationException();}
    public int update(Uri u,ContentValues v,String s,String[] a){throw new UnsupportedOperationException();}
    public int delete(Uri u,String s,String[] a){throw new UnsupportedOperationException();}
}
