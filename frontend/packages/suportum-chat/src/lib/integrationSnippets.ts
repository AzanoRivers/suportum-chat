// Fragmentos de texto del panel Integraciones: el que se pega en el sitio para instalar el widget y el ejemplo de `curl`
// que envia una orden. Son texto plano (se muestran en un bloque de codigo, nunca como HTML). Jamas incluyen una clave
// de servidor real: el ejemplo usa la variable de entorno `$SUPORTUM_SECRET_KEY`.

/** Comillas dobles y saltos de linea no pueden romper el atributo del fragmento: se descartan. */
function attr(value: string): string {
  return value.replace(/["\r\n<>]/g, '')
}

/** Fragmento para montar el widget en el sitio. La api_key publica no es un secreto. */
export function buildInstallSnippet(apiKey: string, apiUrl: string): string {
  return `<SupportumChat apiKey="${attr(apiKey)}" apiUrl="${attr(apiUrl)}" />`
}

/** URL base sin barra final, para componer la ruta del ejemplo. */
export function trimBaseUrl(apiUrl: string): string {
  return apiUrl.trim().replace(/\/+$/, '')
}

/** Ejemplo de `curl` del contrato de ingreso de ordenes (backend b21, seccion 3.1). Servidor a servidor, nunca en el navegador. */
export function buildCurlExample(apiUrl: string): string {
  const base = trimBaseUrl(apiUrl) || 'https://your-suportum-host'
  return [
    `curl -X POST ${base}/api/v1/integrations/orders \\`,
    '  -H "Authorization: Bearer $SUPORTUM_SECRET_KEY" \\',
    '  -H "Content-Type: application/json" \\',
    '  -d \'{',
    '    "type": "boosting",',
    '    "title": "Rating boost 1500 to 2100",',
    '    "customer": { "email": "ana@example.com", "name": "Ana Perez" },',
    '    "external_order_id": "SHOP-1042",',
    '    "payment": { "id": "pi_3Nx0001", "status": "paid", "amount": 49.90, "currency": "USD", "provider": "stripe" },',
    '    "items": [{ "sku": "BOOST-15", "name": "Boost 1500-2100", "quantity": 1, "unit_amount": 49.90 }]',
    '  }\'',
  ].join('\n')
}

/** Ruta de la guia para comercios dentro del repositorio. */
export const ORDER_INTAKE_DOC_PATH = 'docs/integrations/order-intake.md'
