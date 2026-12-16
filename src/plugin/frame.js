// Starts the worker of one plugin. The page around this frame sends the code with a port; the worker gets both, and from
// then on talks to the page itself. Taking the frame away ends the worker, also one that never stops by itself.
addEventListener('message', ({ source, data, ports: [port] }) => {
  if (source !== parent || !port) return;
  const runtime = new Blob([document.getElementById('runtime').textContent], { type: 'text/javascript' });
  const worker = new Worker(URL.createObjectURL(runtime));
  worker.onerror = (event) => parent.postMessage({ problem: String(event.message).slice(0, 300) }, '*');
  worker.postMessage(data, [port]);
}, { once: true });
parent.postMessage({ isReady: true }, '*');
