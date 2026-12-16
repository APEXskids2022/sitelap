var APEXRedirectReceiver=(function(){
function go(ctx){
 try{
  var fc=ctx.getFormContext();
  var gc=Xrm.Utility.getGlobalContext();
  var top_qs="";try{top_qs=window.top.location.search||"";}catch(e){}
  if(/noredirect/i.test(top_qs))return;
  var id=(fc.data.entity.getId()||"").replace(/[{}]/g,"");
  if(!id)return;
  var app="";try{app=new URLSearchParams(top_qs).get("appid")||"";}catch(e){}
  var u=gc.getClientUrl()+"/main.aspx?"+(app?"appid="+app+"&":"")+"pagetype=webresource&webresourceName="+encodeURIComponent("crf9c_/apexreceiverentry.html")+"&data="+id;
  window.top.location.replace(u);
 }catch(e){}
}
return {go:go};
})();
