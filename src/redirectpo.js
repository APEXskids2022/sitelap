var APEXRedirectPO=(function(){
function go(ctx){
 try{
  var fc=ctx.getFormContext();
  var gc=Xrm.Utility.getGlobalContext();
  var qs={};try{qs=gc.getQueryStringParameters()||{};}catch(e){}
  if(qs.noredirect)return;
  var id=(fc.data.entity.getId()||"").replace(/[{}]/g,"");
  var app="";try{app=new URLSearchParams(window.top.location.search).get("appid")||"";}catch(e){}
  var u=gc.getClientUrl()+"/main.aspx?"+(app?"appid="+app+"&":"")+"pagetype=webresource&webresourceName="+encodeURIComponent("crf9c_/apexnewpo.html")+(id?"&data="+id:"");
  window.top.location.replace(u);
 }catch(e){}
}
return {go:go};
})();
