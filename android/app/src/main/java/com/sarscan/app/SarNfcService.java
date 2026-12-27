package com.sarscan.app;
import android.nfc.cardemulation.HostApduService;
import android.os.Bundle;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
/** NFC HCE: quando este dispositivo mostra o QR de sincronização, também
 * emite o mesmo código temporário por NFC — o outro, em qualquer aba da
 * Comunidade (leitor ativo), deteta ao aproximar e liga sozinho.
 * Só o código de emparelhamento viaja; mensagens nunca. */
public class SarNfcService extends HostApduService {
  public static volatile String payload = null;
  private static final byte[] OK = {(byte) 0x90, 0x00};
  private static final byte[] FAIL = {0x6F, 0x00};
  @Override public byte[] processCommandApdu(byte[] apdu, Bundle extras) {
    // SELECT AID (F0 53 41 52 53 59 4E 43 = "SARSYNC") ou GET: devolve payload.
    String p = payload;
    if (p == null || p.isEmpty()) return FAIL;
    byte[] data = p.getBytes(StandardCharsets.UTF_8);
    if (data.length > 240) data = Arrays.copyOf(data, 240);
    byte[] out = new byte[data.length + 2];
    System.arraycopy(data, 0, out, 0, data.length);
    out[data.length] = (byte) 0x90; out[data.length + 1] = 0x00;
    return out;
  }
  @Override public void onDeactivated(int reason) {}
}
