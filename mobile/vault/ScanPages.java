package cn.anxin.local;
import android.content.Context;
import android.graphics.*;
import android.graphics.pdf.PdfRenderer;
import android.os.ParcelFileDescriptor;
import android.util.Base64;
import java.io.*;

// Unlink the private temporary file as soon as PdfRenderer has its descriptor.
final class ScanPages {
    private PdfRenderer pdf;
    synchronized void close(){if(pdf!=null){pdf.close();pdf=null;}}
    synchronized int open(Context c,String encoded){
        close();
        if(encoded.length()>14000000)return 0;
        File file=new File(c.getCacheDir(),"scan.pdf");
        ParcelFileDescriptor fd=null;
        try {
            byte[] bytes=Base64.decode(encoded,Base64.URL_SAFE|Base64.NO_WRAP);
            try(FileOutputStream out=new FileOutputStream(file)){out.write(bytes);}
            finally{java.util.Arrays.fill(bytes,(byte)0);}
            fd=ParcelFileDescriptor.open(file,ParcelFileDescriptor.MODE_READ_ONLY);
            pdf=new PdfRenderer(fd);
            fd=null;
            int count=pdf.getPageCount();
            if(count>25||count==0)close();
            return count;
        }catch(Exception e){close();return 0;}
        finally{file.delete();if(fd!=null)try{fd.close();}catch(IOException ignored){}}
    }
    synchronized String page(int index){
        if(pdf==null||index<0||index>=pdf.getPageCount())return "";
        Bitmap b=null;
        try(PdfRenderer.Page page=pdf.openPage(index)){
            int w=page.getWidth(),h=page.getHeight();
            if(w<1||h<1)return "";
            double scale=Math.min(3.0,2100.0/Math.max(w,h));
            b=Bitmap.createBitmap(Math.max(1,(int)(scale*w)),Math.max(1,(int)(scale*h)),Bitmap.Config.ARGB_8888);
            b.eraseColor(Color.WHITE);
            page.render(b,null,null,PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY);
            ByteArrayOutputStream data=new ByteArrayOutputStream();
            b.compress(Bitmap.CompressFormat.JPEG,95,data);
            return Base64.encodeToString(data.toByteArray(),Base64.URL_SAFE|Base64.NO_WRAP|Base64.NO_PADDING);
        }catch(Exception e){return "";}
        finally{if(b!=null)b.recycle();}
    }
}
