import { BrowserWindow } from 'electron';
import type { ThermalReceiptPayload } from '@pos/shared/receipt';
import { describeError, type Logger } from './logger';
import { renderThermalReceiptHtml } from './receiptHtml';

export { renderThermalReceiptHtml } from './receiptHtml';

export async function printThermalReceiptWindow(
  receipt: ThermalReceiptPayload,
  logger: Logger,
): Promise<boolean> {
  const win = new BrowserWindow({
    show: false,
    width: 340,
    height: 600,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      webSecurity: true,
    },
  });

  try {
    const html = renderThermalReceiptHtml(receipt);
    await win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);

    const printed = await new Promise<boolean>((resolve) => {
      win.webContents.print({ silent: false, printBackground: true }, (success, failureReason) => {
        if (!success && failureReason !== 'Print job canceled') {
          logger.warn('Thermal receipt print reported failure', {
            orderNumber: receipt.orderNumber,
            reason: failureReason,
          });
        }

        resolve(success);
      });
    });

    return printed;
  } catch (err: unknown) {
    logger.error('Failed to print thermal receipt', {
      orderNumber: receipt.orderNumber,
      ...describeError(err),
    });

    return false;
  } finally {
    if (!win.isDestroyed()) {
      win.destroy();
    }
  }
}
