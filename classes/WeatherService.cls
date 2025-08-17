public with sharing class WeatherService {
    private static final String PARTITION = 'WeatherCache';

    public class HourPoint {
        @AuraEnabled public String timestampIso;
        @AuraEnabled public Decimal temperature;
        @AuraEnabled public Decimal humidity;
        @AuraEnabled public Decimal precip;
    }
    public class WeatherDTO {
        @AuraEnabled public List<HourPoint> hourly;
        @AuraEnabled public Datetime fetchedAt;
    }

    @AuraEnabled(cacheable=true)
    public static WeatherDTO getHourly(Decimal lat, Decimal lon, String units) {
        System.debug('WX M0: start lat=' + lat + ' lon=' + lon + ' units=' + units);

        // 1) Validaciones de entrada
        if (lat == null || lon == null) {
            throw new AuraHandledException('Parámetros inválidos: lat y lon son obligatorios.');
        }
        String u = (String.isBlank(units) ? 'metric' : units.toLowerCase());
        String tempUnit = (u == 'imperial') ? 'fahrenheit' : 'celsius';

        // 2) Cache (protegido)
        Cache.OrgPartition part;
        try { part = Cache.Org.getPartition(PARTITION); }
        catch (Exception e) { part = null; System.debug('WX M1: cache partition not available: ' + e.getMessage()); }

        String key = buildCacheKey(lat, lon, u);
        System.debug('WX M2: cache key=' + key);
        if (part != null) {
            try {
                WeatherDTO cached = (WeatherDTO) part.get(key);
                if (cached != null) { System.debug('WX M3: HIT cache'); return cached; }
            } catch (Exception e) {
                System.debug('WX M3: cache get error: ' + e.getMessage());
            }
        }

        // 3) Construcción segura de query string
        String qs = ''
            + '?latitude='  + EncodingUtil.urlEncode(String.valueOf(lat), 'UTF-8')
            + '&longitude=' + EncodingUtil.urlEncode(String.valueOf(lon), 'UTF-8')
            + '&hourly='    + EncodingUtil.urlEncode('temperature_2m,relative_humidity_2m,precipitation_probability', 'UTF-8')
            + '&timezone='  + EncodingUtil.urlEncode('auto', 'UTF-8')
            + '&temperature_unit=' + EncodingUtil.urlEncode(tempUnit, 'UTF-8');

        System.debug('WX M4: qs=' + qs);

        // 4) Callout
        HttpRequest req = new HttpRequest();
        req.setMethod('GET');
        req.setEndpoint('callout:WeatherAPI' + '/v1/forecast' + qs);
        req.setHeader('Content-Type','application/json');
        req.setTimeout(120000);

        Http http = new Http();
        HttpResponse res = http.send(req);

        System.debug('WX M5: status=' + res.getStatusCode());

        if (res.getStatusCode() < 200 || res.getStatusCode() >= 300) {
            System.debug('WX M6: BODY=' + res.getBody());
            throw new AuraHandledException('Callout fallido: ' + res.getStatusCode() + ' - ' + res.getBody());
        }

        // 5) Parseo
        Map<String,Object> json = (Map<String,Object>) JSON.deserializeUntyped(res.getBody());
        if (json == null) throw new AuraHandledException('Respuesta vacía del servicio.');

        Map<String,Object> hourly = (Map<String,Object>) json.get('hourly');
        if (hourly == null) throw new AuraHandledException('Respuesta inválida: falta "hourly". Body=' + res.getBody());

        List<Object> times = (List<Object>) hourly.get('time');
        List<Object> temps = (List<Object>) hourly.get('temperature_2m');
        List<Object> hums  = (List<Object>) hourly.get('relative_humidity_2m');
        List<Object> prec  = (List<Object>) hourly.get('precipitation_probability');

        if (times == null || temps == null || hums == null || prec == null) {
            throw new AuraHandledException('Respuesta incompleta del servicio. Body=' + res.getBody());
        }

        WeatherDTO dto = new WeatherDTO();
        dto.hourly = new List<HourPoint>();
        Integer n = Math.min(Math.min(times.size(), temps.size()), Math.min(hums.size(), prec.size()));
        for (Integer i = 0; i < n; i++) {
            HourPoint p = new HourPoint();
            p.timestampIso = (String) times[i];
            p.temperature  = (Decimal) temps[i];
            p.humidity     = (Decimal) hums[i];
            p.precip       = (Decimal) prec[i];
            dto.hourly.add(p);
        }
        dto.fetchedAt = System.now();

        // 6) Guardar en cache
        if (part != null) {
            try { part.put(key, dto); } catch (Exception e) { System.debug('WX M7: cache put error: ' + e.getMessage()); }
        }
        System.debug('WX M8: OK, horas=' + dto.hourly.size());
        return dto;
    }

    // Key alfanumérica válida para Platform Cache (hash SHA-256 + prefijo)
    private static String buildCacheKey(Decimal lat, Decimal lon, String units) {
        // Ninguno es null porque validamos arriba; igual reforzamos:
        String raw = String.valueOf(lat) + '|' + String.valueOf(lon) + '|' + (String.isBlank(units) ? 'metric' : units);
        String hex = EncodingUtil.convertToHex(
            Crypto.generateDigest('SHA-256', Blob.valueOf(raw))
        );
        return 'WX' + hex.substring(0, 40);
    }
}
