package com.sarscan.app;
import android.nfc.cardemulation.HostApduService;
import android.os.Bundle;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
/** NFC HCE: quando este dispositivo mostra o QR de sincronização, também
 * emite o mesmo código temporário por NFC — o outro, em qualquer aba da
 * Comunidade, deteta ao aproximar e liga sozinho.
 * Dois caminhos, mesmo payload (só o código de emparelhamento; mensagens
 * nunca):
 *  1. AID próprio F053415253594E43 ("SARSYNC"): leitor nativo da app
 *     instalada (APK↔APK) recebe o payload direto no SELECT.
 *  2. NDEF Type 4 Tag (AID D2760000850101): o Chrome Android (Web NFC
 *     scan) lê o código como registo de texto. Sem isto o navegador
 *     nunca lia nada da app — o AID próprio não é NDEF.
 * O navegador nunca EMITE para outro telemóvel (Web NFC write é só para
 * etiquetas); quem emite é sempre a app instalada a mostrar o QR. */
public class SarNfcService extends HostApduService {
  public static volatile String payload = null;
  private static final byte[] OK = {(byte) 0x90, 0x00};
  private static final byte[] FAIL = {0x6F, 0x00};
  private static final byte[] NOT_FOUND = {0x6A, (byte) 0x82};
  // Capability Container: NDEF file E104, máx. 255 bytes, leitura livre.
  private static final byte[] CC = {
      0x00, 0x0F, 0x20, 0x00, 0x3B, 0x00, 0x34,
      0x04, 0x06, (byte) 0xE1, 0x04, 0x00, (byte) 0xFF, 0x00, (byte) 0xFF};
  private int selectedFile = 0; // 0=nenhum, 1=CC (E103), 2=NDEF (E104)

  private static byte[] withOk(byte[] data) {
    byte[] out = Arrays.copyOf(data, data.length + 2);
    out[data.length] = (byte) 0x90;
    out[data.length + 1] = 0x00;
    return out;
  }

  /** Ficheiro NDEF: NLEN + mensagem com 1 registo de texto ("en"+payload). */
  private byte[] ndefFile(String p) {
    byte[] body = p.getBytes(StandardCharsets.UTF_8);
    int recPayload = 3 + body.length; // estado 0x02 + "en" + payload
    byte[] msg = new byte[4 + recPayload];
    msg[0] = (byte) 0xD1; // MB|ME|SR, TNF well-known
    msg[1] = 0x01;        // tipo: 1 byte
    msg[2] = (byte) recPayload;
    msg[3] = 0x54;        // 'T' texto
    msg[4] = 0x02;        // UTF-8, língua com 2 letras
    msg[5] = 'e';
    msg[6] = 'n';
    System.arraycopy(body, 0, msg, 7, body.length);
    byte[] file = new byte[2 + msg.length];
    file[0] = (byte) (msg.length >> 8);
    file[1] = (byte) msg.length;
    System.arraycopy(msg, 0, file, 2, msg.length);
    return file;
  }

  @Override public byte[] processCommandApdu(byte[] apdu, Bundle extras) {
    String p = payload;
    if (p == null || p.isEmpty() || apdu == null || apdu.length < 4) return FAIL;
    int ins = apdu[1] & 0xFF;
    if (ins == 0xA4) { // SELECT
      int p1 = apdu[2] & 0xFF;
      if (p1 == 0x04) { // SELECT aplicação por AID
        selectedFile = 0;
        // AID próprio: devolve logo o payload (leitor nativo APK).
        if (apdu.length >= 12 && (apdu[5] & 0xFF) == 0xF0) {
          byte[] data = p.getBytes(StandardCharsets.UTF_8);
          if (data.length > 240) data = Arrays.copyOf(data, 240);
          return withOk(data);
        }
        return OK; // AID NDEF D2760000850101: segue o protocolo T4T
      }
      if (p1 == 0x00 && apdu.length >= 7) { // SELECT ficheiro por ID
        int id = ((apdu[5] & 0xFF) << 8) | (apdu[6] & 0xFF);
        if (id == 0xE103) { selectedFile = 1; return OK; }
        if (id == 0xE104) { selectedFile = 2; return OK; }
        return NOT_FOUND;
      }
      return FAIL;
    }
    if (ins == 0xB0) { // READ BINARY
      int offset = ((apdu[2] & 0xFF) << 8) | (apdu[3] & 0xFF);
      int le = apdu.length > 4 ? (apdu[4] & 0xFF) : 0;
      if (le == 0) le = 256;
      byte[] file = selectedFile == 1 ? CC
          : selectedFile == 2 ? ndefFile(p) : null;
      if (file == null) return FAIL;
      if (offset >= file.length) return withOk(new byte[0]);
      int n = Math.min(le, file.length - offset);
      return withOk(Arrays.copyOfRange(file, offset, offset + n));
    }
    return FAIL;
  }

  @Override public void onDeactivated(int reason) { selectedFile = 0; }
}
