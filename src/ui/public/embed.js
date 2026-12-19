/**
 * The only script an agency adds to its page:
 *   EmbeddedUI.mount(element, { url, title, onEvent })
 * Events are hints for the page. Ask the API, from your server, for what was really saved.
 */
window.EmbeddedUI = {
  mount(container, { url, title, onEvent }) {
    const frame = document.createElement('iframe');
    const { origin } = new URL(url);

    const receive = (event) => {
      if (event.source !== frame.contentWindow || event.origin !== origin) {
        return;
      }

      if (event.data.type === 'resize') {
        frame.style.height = `${event.data.height}px`;

        return;
      }

      onEvent?.(event.data);
    };

    frame.title = title;
    frame.setAttribute('sandbox', 'allow-scripts allow-forms allow-same-origin');
    window.addEventListener('message', receive);
    // Listen before loading, so the first message is not missed.
    frame.src = url;
    container.append(frame);

    return {
      unmount() {
        window.removeEventListener('message', receive);
        frame.remove();
      },
    };
  },
};
