public with sharing class WeatherAPI {
    @AuraEnabled(cacheable=true)
    public static String getWeather() {
        try {
            Http http = new Http();
            HttpRequest req = new HttpRequest();
            
            // Usar Named Credential (debe llamarse WeatherAPI)
            req.setEndpoint('callout:WeatherAPI/v1/forecast?latitude=-34.6131&longitude=-58.3772&hourly=temperature_2m,relative_humidity_2m,precipitation_probability');
            req.setMethod('GET');
            req.setHeader('Content-Type', 'application/json');

            HttpResponse res = http.send(req);
            if (res.getStatusCode() == 200) {
                return res.getBody();
            } else {
                throw new CalloutException('Error en llamada: ' + res.getStatusCode() + ' - ' + res.getBody());
            }
        } catch (Exception e) {
            throw new AuraHandledException('Error al obtener datos del clima: ' + e.getMessage());
        }
    }
}
