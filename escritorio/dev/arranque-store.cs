// mito-arranque.exe: «Arrancar con Windows» en la versión de la Microsoft Store. Va dentro del paquete (los procesos
// que no son del paquete, como PowerShell, no tienen su identidad y Windows no les deja tocar su tarea de inicio).
//   mito-arranque            escribe el estado (Enabled, Disabled, DisabledByUser…)
//   mito-arranque on | off   lo enciende o lo apaga y escribe cómo queda
// Se compila con dev/arranque-store.js (el csc.exe de .NET Framework que trae Windows).
using System;
using System.Threading;
using Windows.ApplicationModel;
using Windows.Foundation;

static class Arranque {
  const string TaskId = "MitoArranque";

  static T Wait<T>(IAsyncOperation<T> op) {
    for (int i = 0; op.Status == AsyncStatus.Started && i < 400; i++) Thread.Sleep(20);
    if (op.Status != AsyncStatus.Completed) throw new Exception(op.Status == AsyncStatus.Error ? op.ErrorCode.Message : "sin respuesta");
    return op.GetResults();
  }

  static int Main(string[] args) {
    try {
      StartupTask task = Wait(StartupTask.GetAsync(TaskId));
      string want = args.Length > 0 ? args[0] : "";
      if (want == "on") Wait(task.RequestEnableAsync());
      else if (want == "off") task.Disable();
      Console.WriteLine(Wait(StartupTask.GetAsync(TaskId)).State);
      return 0;
    } catch (Exception e) {
      Console.Error.WriteLine(e.Message);
      return 1;
    }
  }
}
