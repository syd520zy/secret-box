package cn.anxin.courier;

import android.app.Activity;
import android.graphics.*;
import android.graphics.drawable.GradientDrawable;
import android.graphics.drawable.RippleDrawable;
import android.content.res.ColorStateList;
import android.os.*;
import android.text.InputType;
import android.view.*;
import android.view.inputmethod.InputMethodManager;
import android.widget.*;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;

/** The network plugin shares the vault's visual language, never its WebView or data. */
abstract class PluginScreen extends Activity {
    static final int INK=0xff293e55, SUB=0xff536b85, LINE=0xffe0e9ef, BLUE=0xff1cb0f6,
        LINK=0xff047bb7, PALE=0xffe9f8ff, WHITE=0xffffffff, RED=0xffb73e35, GREEN=0xff318241;
    static final int FULL=-1, AUTO=-2;
    private LinearLayout header,body,card;
    private ScrollView scroll;

    int dp(int v){return Math.round(getResources().getDisplayMetrics().density*v);}
    private GradientDrawable box(int fill,int edge,int radius){
        GradientDrawable d=new GradientDrawable();
        d.setColor(fill);
        d.setCornerRadius(dp(radius));
        if(edge!=0)d.setStroke(dp(2),edge);
        return d;
    }
    private void press(View view,int fill,int edge,int radius){
        view.setBackground(new RippleDrawable(ColorStateList.valueOf(0x24117eb5),
            box(fill,edge,radius),box(WHITE,0,radius)));
    }
    private LinearLayout row(){
        LinearLayout r=new LinearLayout(this);
        r.setGravity(Gravity.CENTER_VERTICAL);
        return r;
    }
    private LinearLayout column(){
        LinearLayout c=new LinearLayout(this);
        c.setOrientation(LinearLayout.VERTICAL);
        return c;
    }
    private LinearLayout.LayoutParams size(int w,int h){return new LinearLayout.LayoutParams(w,h);}
    private LinearLayout.LayoutParams weight(float w){return new LinearLayout.LayoutParams(0,AUTO,w);}
    private TextView text(String value,int sp,int color,boolean bold){
        TextView t=new TextView(this);
        t.setText(value);t.setTextColor(color);t.setTextSize(sp);
        t.setIncludeFontPadding(false);t.setLineSpacing(dp(2),1);
        if(bold)t.setTypeface(Typeface.DEFAULT_BOLD);
        return t;
    }
    @Override public void onCreate(Bundle state){
        super.onCreate(state);
        Window window=getWindow();
        window.addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        window.setStatusBarColor(WHITE);window.setNavigationBarColor(WHITE);
        window.setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE);
        LinearLayout root=column();
        root.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO_EXCLUDE_DESCENDANTS);
        root.setBackgroundColor(WHITE);
        header=row();header.setPadding(dp(16),dp(10),dp(16),dp(8));
        root.addView(header,size(FULL,AUTO));
        scroll=new ScrollView(this);
        scroll.setFillViewport(true);
        body=column();body.setPadding(dp(16),dp(8),dp(16),dp(28));
        scroll.addView(body);
        root.addView(scroll,new LinearLayout.LayoutParams(FULL,0,1));
        setContentView(root);
        window.getInsetsController().setSystemBarsAppearance(
            WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS|WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS,
            WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS|WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS);
        if(Build.VERSION.SDK_INT>=33)getOnBackInvokedDispatcher().registerOnBackInvokedCallback(
            android.window.OnBackInvokedDispatcher.PRIORITY_DEFAULT,this::back);
    }
    void back(){finish();}
    @Override public void onBackPressed(){back();}
    private View iconButton(String name,String hint,View.OnClickListener action){
        View v=new HelperIcon(this,name,SUB);
        v.setContentDescription(hint);
        press(v,WHITE,LINE,15);v.setOnClickListener(action);
        return v;
    }
    void heading(String title){
        getSystemService(InputMethodManager.class).hideSoftInputFromWindow(body.getWindowToken(),0);
        header.removeAllViews();body.removeAllViews();card=null;
        header.addView(iconButton("back","返回",v->back()),size(dp(44),dp(44)));
        TextView h=text(title,21,INK,true);
        h.setAccessibilityHeading(true);h.setPadding(dp(12),0,dp(4),0);
        header.addView(h,weight(1));
        scroll.scrollTo(0,0);
    }
    void refreshButton(View.OnClickListener click){
        header.addView(iconButton("refresh","刷新状态",click),size(dp(44),dp(44)));
    }
    void feedback(String message){
        runOnUiThread(()->{if(!isFinishing()&&!isDestroyed())Toast.makeText(this,message,Toast.LENGTH_LONG).show();});
    }
    void section(String name){
        TextView t=text(name,15,SUB,true);
        t.setAccessibilityHeading(true);
        t.setPadding(dp(3),dp(18),0,dp(9));body.addView(t);
        card=column();
        card.setBackground(box(WHITE,LINE,20));
        card.setPadding(dp(14),dp(5),dp(14),dp(6));
        body.addView(card,size(FULL,AUTO));
    }
    private LinearLayout target(){return card==null?body:card;}
    void put(View v){
        LinearLayout.LayoutParams lp=size(FULL,AUTO);
        lp.setMargins(0,dp(5),0,dp(6));target().addView(v,lp);
    }
    TextView label(String value){
        TextView t=text(value,14,SUB,false);
        t.setPadding(0,dp(3),0,dp(3));put(t);return t;
    }
    TextView value(String value){
        TextView t=text(value,16,INK,true);put(t);return t;
    }
    void banner(String icon,String title,String description){
        LinearLayout r=row();r.setBackground(box(PALE,0,22));
        r.setPadding(dp(14),dp(16),dp(14),dp(16));
        r.addView(new HelperIcon(this,icon,LINK),size(dp(52),dp(52)));
        LinearLayout words=column();
        words.setPadding(dp(12),0,0,0);
        words.addView(text(title,18,0xff175980,true));
        TextView info=text(description,14,0xff466681,false);
        info.setPadding(0,dp(4),0,0);words.addView(info);
        r.addView(words,weight(1));put(r);
    }
    void menu(String icon,String title,String detail,int tint,int bg,View.OnClickListener click){
        if(target().getChildCount()>0){
            View divider=new View(this);divider.setBackgroundColor(LINE);
            target().addView(divider,size(FULL,dp(1)));
        }
        LinearLayout r=row();
        r.setMinimumHeight(dp(60));r.setPadding(0,dp(12),0,dp(12));
        View glyph=new HelperIcon(this,icon,tint);
        glyph.setBackground(box(bg,0,11));
        r.addView(glyph,size(dp(36),dp(36)));
        LinearLayout words=column();words.setPadding(dp(11),0,dp(5),0);
        words.addView(text(title,16,INK,true));
        if(!detail.isEmpty()){
            TextView info=text(detail,13,SUB,false);info.setPadding(0,dp(3),0,0);
            words.addView(info);
        }
        r.addView(words,weight(1));
        r.addView(new HelperIcon(this,"next",0xff86a5bf),size(dp(22),dp(22)));
        r.setContentDescription(title+"，"+detail);
        r.setFocusable(true);press(r,WHITE,0,10);r.setOnClickListener(click);
        target().addView(r,size(FULL,AUTO));
    }
    Switch toggle(String name,boolean checked){
        Switch control=new Switch(this);
        control.setText(name);control.setTextSize(16);control.setTextColor(INK);
        control.setMinHeight(dp(48));control.setSwitchMinWidth(dp(48));control.setShowText(false);
        GradientDrawable track=box(WHITE,0,14);track.setSize(dp(48),dp(28));
        // Keep the thumb's optical bounds equal to the track height on Android Switch.
        android.graphics.drawable.ShapeDrawable thumb=new android.graphics.drawable.ShapeDrawable(
            new android.graphics.drawable.shapes.OvalShape(){
                @Override public void draw(Canvas canvas,Paint paint){
                    canvas.drawCircle(getWidth()/2,getHeight()/2,dp(11),paint);
                }
            });
        thumb.setIntrinsicWidth(dp(28));thumb.setIntrinsicHeight(dp(28));
        control.setTrackDrawable(track);control.setSplitTrack(false);
        control.setTrackTintList(new ColorStateList(new int[][]{{android.R.attr.state_checked},{}},
            new int[]{0xff51b918,0xffc3d2de}));
        control.setThumbDrawable(thumb);
        control.setThumbTintList(ColorStateList.valueOf(WHITE));
        control.setChecked(checked);put(control);return control;
    }
    EditText field(String name,boolean secret){
        TextView title=text(name,14,INK,true);
        title.setPadding(0,dp(9),0,0);target().addView(title);
        EditText f=new EditText(this);f.setId(View.generateViewId());title.setLabelFor(f.getId());
        f.setHint(secret?"请输入或粘贴":"请输入"+name);
        f.setSingleLine();f.setSaveEnabled(false);f.setMinHeight(dp(49));
        f.setBackground(box(0xfff7fafc,LINE,14));f.setTextColor(INK);f.setHintTextColor(0xff788fa4);f.setTextSize(16);
        f.setPadding(dp(12),dp(10),dp(12),dp(10));
        if(secret)f.setInputType(InputType.TYPE_CLASS_TEXT|InputType.TYPE_TEXT_VARIATION_PASSWORD);
        put(f);return f;
    }
    private Button button(String name,boolean primary,View.OnClickListener click){
        Button b=new Button(this);
        b.setText(name);b.setTextSize(15);b.setAllCaps(false);b.setTypeface(Typeface.DEFAULT_BOLD);
        b.setTextColor(primary?WHITE:INK);b.setStateListAnimator(null);
        b.setMinimumWidth(0);b.setMinWidth(0);b.setMinHeight(dp(48));
        b.setPadding(dp(6),dp(9),dp(6),dp(9));
        press(b,primary?BLUE:WHITE,primary?0:LINE,15);
        b.setOnClickListener(click);
        b.setOnTouchListener((v,e)->{
            v.setTranslationY(e.getActionMasked()==MotionEvent.ACTION_DOWN?dp(2):0);
            return false;
        });
        return b;
    }
    Button action(String name,View.OnClickListener click){
        Button b=button(name,false,click);put(b);return b;
    }
    void actions(String cancel,View.OnClickListener left,String submit,View.OnClickListener right){
        LinearLayout r=row();r.setBaselineAligned(false);
        Button secondary=button(cancel,false,left);
        r.addView(secondary,weight(1));
        LinearLayout.LayoutParams lp=weight(1.55f);lp.leftMargin=dp(9);
        r.addView(button(submit,true,right),lp);put(r);
    }
    void submit(String name,View.OnClickListener click){actions("取消",v->back(),name,click);}
    String date(long time){
        return time<=0?"暂无":new SimpleDateFormat("yyyy-MM-dd HH:mm",Locale.CHINA).format(new Date(time));
    }
}
