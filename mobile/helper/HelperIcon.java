package cn.anxin.courier;

import android.content.Context;
import android.graphics.*;
import android.view.View;

/** Icons share a 24 unit grid so menu tiles, chevrons and header buttons align. */
final class HelperIcon extends View {
    private final String name;
    private final Paint pen=new Paint(Paint.ANTI_ALIAS_FLAG);
    HelperIcon(Context context,String name,int color){
        super(context);
        this.name=name;
        setImportantForAccessibility(IMPORTANT_FOR_ACCESSIBILITY_NO);
        pen.setColor(color);
        pen.setStyle(Paint.Style.STROKE);
        pen.setStrokeJoin(Paint.Join.ROUND);
        pen.setStrokeCap(Paint.Cap.ROUND);
        pen.setStrokeWidth(2.1f);
    }
    private void line(Canvas c,float... coords){
        Path p=new Path();
        p.moveTo(coords[0],coords[1]);
        for(int n=2;n<coords.length;n+=2)p.lineTo(coords[n],coords[n+1]);
        c.drawPath(p,pen);
    }
    @Override protected void onDraw(Canvas c){
        float scale=Math.min(getWidth(),getHeight())/24f*("cloud".equals(name)||"next".equals(name)?.9f:.61f);
        c.translate(getWidth()/2f,getHeight()/2f);c.scale(scale,scale);c.translate(-12,-12);
        switch(name){
            case "back":line(c,11,5,4,12,11,19);line(c,5,12,20,12);break;
            case "next":line(c,9,6,15,12,9,18);break;
            case "refresh":
                c.drawArc(4,4,20,20,44,272,false,pen);line(c,19,3,19,8,14,8);break;
            case "cloud":
                Path p=new Path();p.moveTo(6,20);p.cubicTo(0,20,0,11,5,10);
                p.cubicTo(6,2,17,2,18,10);p.cubicTo(24,10,25,20,18,20);p.close();
                pen.setStyle(Paint.Style.FILL);pen.setColor(0xff1cb0f6);c.drawPath(p,pen);
                pen.setStyle(Paint.Style.STROKE);pen.setColor(Color.WHITE);line(c,8,13,11,16,16,10);break;
            case "time":
                c.drawCircle(12,12,9,pen);line(c,12,7,12,12,16,14);break;
            case "family":
                c.drawCircle(9,8,3.5f,pen);c.drawArc(2,14,16,25,180,180,false,pen);
                c.drawArc(12,5,19,12,-60,125,false,pen);c.drawArc(12,14,22,25,-80,80,false,pen);break;
            case "check":
                line(c,12,2,21,6,20,14,17,19,12,22,7,19,4,14,3,6,12,2);
                line(c,8,12,11,15,16,9);break;
            case "server":
                for(int y:new int[]{3,14}){
                    c.drawRoundRect(3,y,21,y+7,2,2,pen);c.drawPoint(7,y+3.5f,pen);
                }break;
            case "upload":case "download":
                line(c,3,16,3,20,21,20,21,16);line(c,12,3,12,15);
                if("upload".equals(name))line(c,7,8,12,3,17,8);
                else line(c,7,10,12,15,17,10);
                break;
        }
    }
}
