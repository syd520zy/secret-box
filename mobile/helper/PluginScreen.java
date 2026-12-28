package cn.anxin.courier;

import android.app.Activity;
import android.graphics.drawable.GradientDrawable;
import android.os.Bundle;
import android.text.InputType;
import android.view.*;
import android.widget.*;
import java.text.DateFormat;
import java.util.Date;

abstract class PluginScreen extends Activity {
    final int ink=0xff253f36, green=0xff306049, linen=0xfff6f5ef;
    LinearLayout layout;
    ScrollView scroll;
    int dp(int v){return Math.round(getResources().getDisplayMetrics().density*v);}
    GradientDrawable box(int color){
        GradientDrawable shape=new GradientDrawable();shape.setColor(color);shape.setCornerRadius(dp(14));return shape;
    }
    @Override public void onCreate(Bundle state){
        super.onCreate(state);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        getWindow().setStatusBarColor(green);getWindow().setNavigationBarColor(green);
        scroll=new ScrollView(this);
        layout=new LinearLayout(this);layout.setOrientation(LinearLayout.VERTICAL);
        layout.setPadding(dp(18),dp(12),dp(18),dp(32));
        layout.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO_EXCLUDE_DESCENDANTS);
        scroll.setBackgroundColor(linen);scroll.addView(layout);setContentView(scroll);
    }
    void heading(String text){
        layout.removeAllViews();
        TextView back=label("‹  返回");back.setOnClickListener(v->finish());back.setTextColor(green);
        TextView title=label(text);title.setTextSize(25);title.setTypeface(null,1);
        scroll.scrollTo(0,0);
    }
    void feedback(String message){runOnUiThread(()->Toast.makeText(this,message,Toast.LENGTH_LONG).show());}
    TextView label(String value){
        TextView t=new TextView(this);t.setText(value);t.setTextColor(ink);t.setTextSize(16);
        t.setPadding(dp(3),dp(12),dp(3),dp(10));t.setLineSpacing(dp(3),1);layout.addView(t);return t;
    }
    EditText field(String hint,boolean secret){
        EditText f=new EditText(this);f.setHint(hint);f.setSingleLine();f.setSaveEnabled(false);
        f.setBackground(box(0xffffffff));f.setTextColor(ink);f.setHintTextColor(0xff687d73);f.setTextSize(16);
        f.setPadding(dp(13),dp(12),dp(13),dp(12));
        if(secret)f.setInputType(InputType.TYPE_CLASS_TEXT|InputType.TYPE_TEXT_VARIATION_PASSWORD);
        put(f);return f;
    }
    void put(View v){
        LinearLayout.LayoutParams lp=new LinearLayout.LayoutParams(-1,-2);lp.setMargins(0,dp(5),0,dp(5));layout.addView(v,lp);
    }
    Button action(String name,View.OnClickListener listener){
        Button b=new Button(this);b.setText(name);b.setTextSize(15);b.setAllCaps(false);
        b.setBackground(box(0xffe4ebe1));b.setTextColor(green);b.setOnClickListener(listener);put(b);return b;
    }
    void primary(String name,View.OnClickListener listener){Button b=action(name,listener);b.setBackground(box(green));b.setTextColor(0xffffffff);}
    String date(long time){return time<=0?"暂无":DateFormat.getDateTimeInstance().format(new Date(time));}
}
