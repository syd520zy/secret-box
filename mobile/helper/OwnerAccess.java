package cn.anxin.courier;

import android.content.*;
import android.hardware.biometrics.*;
import android.os.CancellationSignal;
import android.security.keystore.*;
import android.util.Base64;
import java.nio.charset.StandardCharsets;
import java.security.*;
import java.security.spec.*;
import java.util.Arrays;
import javax.crypto.Cipher;
import javax.crypto.spec.*;

/** Only the public key is used while pairing. Each private-key operation needs a fresh system prompt. */
final class OwnerAccess {
    enum Role {
        CHECKIN("owner.checkin","确认本人签到"), MANAGE("owner.manage","验证后管理家庭传承");
        final String name,title;
        Role(String name,String title){this.name=name;this.title=title;}
    }
    private static final String STORE="AndroidKeyStore";
    private static final String MODE="RSA/ECB/OAEPWithSHA-256AndMGF1Padding";
    private static final OAEPParameterSpec OAEP=new OAEPParameterSpec("SHA-256","MGF1",MGF1ParameterSpec.SHA1,PSource.PSpecified.DEFAULT);
    static boolean saved(Context c,Role role){return Upload.prefs(c).contains(role.name);}
    private static String prefix(Role role,String base)throws Exception{
        return role.name+"|"+Upload.hash(base.getBytes(StandardCharsets.UTF_8))+"|";
    }
    private static KeyStore store()throws Exception{
        KeyStore keys=KeyStore.getInstance(STORE);keys.load(null);return keys;
    }
    private static String seal(Role role,String base,String token)throws Exception{
        KeyStore keys=store();
        if(!keys.containsAlias(role.name)){
            KeyPairGenerator g=KeyPairGenerator.getInstance("RSA",STORE);
            g.initialize(new KeyGenParameterSpec.Builder(role.name,KeyProperties.PURPOSE_DECRYPT)
                .setKeySize(2048).setDigests(KeyProperties.DIGEST_SHA256)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_RSA_OAEP)
                .setUserAuthenticationRequired(true).setUserAuthenticationParameters(0,
                    KeyProperties.AUTH_BIOMETRIC_STRONG|KeyProperties.AUTH_DEVICE_CREDENTIAL).build());
            g.generateKeyPair();
        }
        PublicKey pub=KeyFactory.getInstance("RSA").generatePublic(
            new X509EncodedKeySpec(keys.getCertificate(role.name).getPublicKey().getEncoded()));
        Cipher cipher=Cipher.getInstance(MODE);
        cipher.init(Cipher.ENCRYPT_MODE,pub,OAEP);
        byte[] bytes=(prefix(role,base)+token).getBytes(StandardCharsets.UTF_8);
        try{return Base64.encodeToString(cipher.doFinal(bytes),Base64.NO_WRAP);}
        finally{Arrays.fill(bytes,(byte)0);}
    }
    static void pair(SharedPreferences.Editor edit,String base,String checkin,String manage)throws Exception{
        if(checkin.length()<32||manage.length()<32||manage.equals(checkin))throw new IllegalArgumentException();
        edit.putString(Role.CHECKIN.name,seal(Role.CHECKIN,base,checkin));
        edit.putString(Role.MANAGE.name,seal(Role.MANAGE,base,manage));
    }
    static void forget(Context c)throws Exception{
        if(!Upload.prefs(c).edit().remove(Role.CHECKIN.name).remove(Role.MANAGE.name).commit())
            throw new java.io.IOException();
        KeyStore keys=store();
        for(Role role:Role.values())keys.deleteEntry(role.name);
    }
    interface Result {void ready(String token);}
    private CancellationSignal pending;
    void cancel(){
        CancellationSignal active=pending;pending=null;
        if(active!=null)active.cancel();
    }
    void verify(PluginScreen page,Role role,String manual,Result result){
        if(pending!=null)return;
        try{
            String secret=Upload.prefs(page).getString(role.name,null);
            String base=Upload.base(page);
            BiometricPrompt.CryptoObject crypto=null;
            if(secret!=null){
                Cipher cipher=Cipher.getInstance(MODE);
                cipher.init(Cipher.DECRYPT_MODE,store().getKey(role.name,null),OAEP);
                crypto=new BiometricPrompt.CryptoObject(cipher);
            }else if(manual.length()<32){page.feedback("请先完成设备配对");return;}
            BiometricPrompt prompt=new BiometricPrompt.Builder(page).setTitle(role.title)
                .setAllowedAuthenticators(BiometricManager.Authenticators.BIOMETRIC_STRONG|
                    BiometricManager.Authenticators.DEVICE_CREDENTIAL).build();
            CancellationSignal active=new CancellationSignal();pending=active;
            BiometricPrompt.AuthenticationCallback callback=new BiometricPrompt.AuthenticationCallback(){
                @Override public void onAuthenticationError(int error,CharSequence message){
                    if(pending!=active)return;
                    pending=null;page.feedback(message.toString());
                }
                @Override public void onAuthenticationSucceeded(BiometricPrompt.AuthenticationResult response){
                    if(pending!=active||page.isFinishing()||page.isDestroyed())return;
                    pending=null;
                    if(!base.equals(Upload.base(page)))return;
                    if(secret==null){result.ready(manual);return;}
                    if(!secret.equals(Upload.prefs(page).getString(role.name,null)))return;
                    try{
                        byte[] data=response.getCryptoObject().getCipher().doFinal(Base64.decode(secret,Base64.NO_WRAP));
                        String value;
                        try{value=new String(data,StandardCharsets.UTF_8);}finally{Arrays.fill(data,(byte)0);}
                        String bound=prefix(role,base);
                        if(!value.startsWith(bound))throw new GeneralSecurityException();
                        result.ready(value.substring(bound.length()));
                    }catch(Exception e){page.feedback("设备验证失效，请在连接设置重新配对");}
                }
            };
            if(crypto==null)prompt.authenticate(active,page.getMainExecutor(),callback);
            else prompt.authenticate(crypto,active,page.getMainExecutor(),callback);
        }catch(Exception e){cancel();page.feedback("请检查手机锁屏设置，或在连接设置中解除后重新配对");}
    }
}
