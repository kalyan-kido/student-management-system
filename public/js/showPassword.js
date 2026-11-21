// Adds a Show / Hide button to every password box on the page.
(function () {
  var css =
    '.pw-wrap{position:relative;display:block;}' +
    '.pw-toggle{position:absolute;top:50%;right:8px;transform:translateY(-50%);' +
    'background:none;border:0;padding:4px 6px;margin:0;width:auto;cursor:pointer;' +
    'font:600 12px/1 Inter,Arial,sans-serif;color:#B3211E;letter-spacing:.3px;}' +
    '.pw-toggle:hover{background:none;color:#8E0510;text-decoration:underline;}' +
    '.pw-toggle:focus-visible{outline:2px solid #E8B923;outline-offset:2px;border-radius:4px;}';

  var style = document.createElement('style');
  style.textContent = css;
  document.head.appendChild(style);

  function enhance(input) {
    if (input.getAttribute('data-pw-toggle')) return;
    input.setAttribute('data-pw-toggle', '1');

    var cs = window.getComputedStyle(input);
    var narrow = input.parentNode.clientWidth - input.offsetWidth > 10;
    var width = input.offsetWidth;

    var wrap = document.createElement('div');
    wrap.className = 'pw-wrap';
    wrap.style.marginTop = cs.marginTop;
    wrap.style.marginBottom = cs.marginBottom;
    if (narrow) { wrap.style.width = width + 'px'; wrap.style.maxWidth = '100%'; }

    input.parentNode.insertBefore(wrap, input);
    wrap.appendChild(input);
    input.style.marginTop = '0';
    input.style.marginBottom = '0';
    input.style.display = 'block';
    input.style.paddingRight = '56px';

    var btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'pw-toggle';
    btn.textContent = 'Show';
    btn.setAttribute('aria-label', 'Show password');
    btn.setAttribute('aria-pressed', 'false');
    wrap.appendChild(btn);

    function setHidden() {
      input.type = 'password';
      btn.textContent = 'Show';
      btn.setAttribute('aria-label', 'Show password');
      btn.setAttribute('aria-pressed', 'false');
    }

    btn.addEventListener('click', function () {
      if (input.type === 'password') {
        input.type = 'text';
        btn.textContent = 'Hide';
        btn.setAttribute('aria-label', 'Hide password');
        btn.setAttribute('aria-pressed', 'true');
      } else {
        setHidden();
      }
      input.focus();
    });

    if (input.form) input.form.addEventListener('submit', setHidden);
    window.addEventListener('pageshow', setHidden);
  }

  function init() {
    var boxes = document.querySelectorAll('input[type="password"]');
    for (var i = 0; i < boxes.length; i++) enhance(boxes[i]);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
